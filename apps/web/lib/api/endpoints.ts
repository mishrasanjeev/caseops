import {
  apiDownloadRequest,
  apiRequest,
  fetchBlobWithTimeout,
  getCsrfHeaders,
  type FetchedBlob,
} from "./client";
import { API_BASE_URL, ApiError, NetworkError } from "./config";
import { fileNameFromDisposition, nameWithExtension, saveBlob } from "@/lib/download";
import type { components } from "./openapi-types";
import {
  type AuthContext,
  type AuthSession,
  type AffidavitIntelligenceResponse,
  type BillingCheckoutResponse,
  type BillingCreditLedgerResponse,
  type BillingCurrentResponse,
  type BillingInvoiceListResponse,
  type BillingPlansResponse,
  type BillingUsageReportResponse,
  type CalendarConnectionListResponse,
  type CalendarConnectionRecord,
  type CalendarEventKind,
  type CalendarEventListResponse,
  type CalendarEventSyncResponse,
  type CalendarSummaryResponse,
  type CalendarSyncStatusResponse,
  type CalendarProviderEventCandidateListResponse,
  type CalendarProviderEventCandidateRecord,
  type ConnectorRegistryResponse,
  type ConnectorHealthListResponse,
  type OutlookReadinessTestResponse,
  type OutlookBulkSyncResponse,
  type OutlookTenantConfigurationResponse,
  type CommunicationChannel,
  type CommunicationDirection,
  type CommunicationListResponse,
  type CommunicationRecord,
  type CommunicationTimelineFilter,
  type CommunicationTimelineResponse,
  type ContractsList,
  type CauseListPreviewResponse,
  type DecisionKind,
  type Draft,
  type DraftingDataExtractionResponse,
  type DraftingDataField,
  type DraftList,
  type DraftType,
  type IpPleadingTemplateList,
  type IpDraftValidationReport,
  type IpNiceClassCatalogue,
  type EmailRenderResponse,
  type EmailTemplateListResponse,
  type EmailTemplateRecord,
  type EmailTemplateVariable,
  type ForumCatalogAliasListResponse,
  type ForumCatalogAliasRecord,
  type ForumCatalogAliasType,
  type ForumCatalogAliasVerificationStatus,
  type ForumCatalogResponse,
  type HearingCoachReportResponse,
  type HearingCoachStatusResponse,
  type HearingPack,
  type LegalKnowledgeGraphResponse,
  type LitigationIntelligenceReviewAction,
  type LitigationIntelligenceReviewItem,
  type LitigationIntelligenceReviewMutationResponse,
  type Matter,
  type MatterAuditList,
  type MatterBillingProfile,
  type MatterBillingProfileListResponse,
  type MatterBillingRate,
  type MatterComplianceListResponse,
  type MatterDashboardSummary,
  type MatterPortfolioHealth,
  type MatterFileQAAnswerMode,
  type MatterFileQAAnalysisLanguage,
  type MatterFileQAExportNoteResponse,
  type MatterFileQAHistoryResponse,
  type MatterFileQAResponse,
  type MatterHearingFollowUp,
  type MatterHearingPortfolio,
  type LitigationIntelligenceReviewResponse,
  type MockHearingListResponse,
  type MockHearingReadinessResponse,
  type MockHearingSession,
  type ProceedingIntelligenceResponse,
  type MatterStrategyEntry,
  type MatterStrategyEntryList,
  type MatterStrategyEntryStatus,
  type MatterStrategyEntryType,
  type MatterTimelineResponse,
  type MatterTag,
  type MatterTagsList,
  type MattersList,
  type NextHearingHistoryResponse,
  type NotificationRuleListResponse,
  type NotificationRuleRecord,
  type OutsideCounselWorkspace,
  type PredictiveIntelligenceResponse,
  type Recommendation,
  type RecommendationList,
  type RecommendationObjectiveContext,
  type RecommendationType,
  type DemoRequestResponse,
  type PlatformCompanyProfitabilityResponse,
  type PlatformEnrollmentsResponse,
  type PlatformMarginAlertsResponse,
  type PlatformOverviewResponse,
  type PlatformProfitReportResponse,
  type PlatformProviderEventsResponse,
  type InvoiceNumberPreviewResponse,
  type ProviderOperationActionResponse,
  type ProviderOperationListResponse,
  type TenantDataGovernanceIntegrityReport,
  type TenantLegalHoldSummary,
  type TenantDataOperationDryRunListResponse,
  type TenantDataOperationDryRunInput,
  type TenantDataOperationTenantDryRunInput,
  type TenantDataOperationDryRunRecord,
  type TenantDataClassCatalogResponse,
  type ProviderOperationReplayBatchResponse,
  type ProviderOperationReplayPreviewResponse,
  type ProviderCostProfileListResponse,
  type ProviderCostProfileRecord,
  type ProviderAdapterContractRecord,
  type ProviderReadinessListResponse,
  type TenantConnectorRegistryResponse,
  type MarginSimulationListResponse,
  type MarginSimulationRecord,
  type MarginReadinessResponse,
  type MFASecurityStatusResponse,
  type MFAEnrollmentStartResponse,
  type MFAEnrollmentVerifyResponse,
  type MFAStepUpResponse,
  type PineLabsUatReadinessResponse,
  type ProductionBillingSignoffResponse,
  type PasswordResetReadinessResponse,
  type SecretRotationEvidenceListResponse,
  type PlatformProductionReadinessResponse,
  type FinanceListResponse,
  type CaseTrackingSupportMatrixTenantResponse,
  type CaseTrackingSupportMatrixAdminResponse,
  type TenantEnterpriseReadinessResponse,
  type MailboxConnectionRecord,
  type MailboxConnectionStartResponse,
  type GoogleWorkspaceReadinessTestResponse,
  type GoogleWorkspaceTenantConfigurationResponse,
  type GoogleDriveConnectionRecord,
  type GoogleDriveConnectionStartResponse,
  type GoogleDriveFileListResponse,
  type GoogleDriveStatusResponse,
  type DriveCandidateListResponse,
  type DriveCandidateSyncResponse,
  type DriveSyncControlRecord,
  type InboundEmailAliasListResponse,
  type InboundEmailAliasRecord,
  type InboundEmailEventListResponse,
  type MailboxMessageReviewResponse,
  type Microsoft365ReadinessTestResponse,
  type Microsoft365TenantConfigurationResponse,
  type NotificationPreferenceResponse,
  type PhoneChannel,
  type PhoneChannelAdminResponse,
  type PhoneContactStatusResponse,
  type MailboxImportResponse,
  type MailboxStatusResponse,
  type MailboxWatchResponse,
  authContext,
  authSession,
  affidavitIntelligenceResponse,
  billingCheckoutResponse,
  billingCreditLedgerResponse,
  billingCurrentResponse,
  billingInvoiceListResponse,
  billingPlansResponse,
  billingUsageReportResponse,
  calendarConnectionRecord,
  calendarConnectionListResponse,
  calendarConnectionStartResponse,
  calendarEventListResponse,
  calendarEventSyncResponse,
  calendarSummaryResponse,
  calendarSyncStatusResponse,
  calendarProviderEventCandidateListResponse,
  calendarProviderEventCandidateRecord,
  connectorRegistryResponse,
  connectorHealthListResponse,
  outlookReadinessTestResponse,
  outlookBulkSyncResponse,
  outlookTenantConfigurationResponse,
  communicationListResponse,
  communicationRecord,
  communicationTimelineResponse,
  contractsList,
  causeListPreviewResponse,
  demoRequestResponse,
  draft,
  draftingDataExtractionResponse,
  draftingDataField,
  draftList,
  ipPleadingTemplateList,
  ipDraftValidationReport,
  ipNiceClassCatalogue,
  emailRenderResponse,
  emailTemplateListResponse,
  emailTemplateRecord,
  forumCatalogAliasListResponse,
  forumCatalogAliasRecord,
  forumCatalogResponse,
  hearingCoachReportResponse,
  hearingCoachStatusResponse,
  hearingPack,
  legalKnowledgeGraphResponse,
  matter,
  matterAuditList,
  matterBillingProfile,
  matterBillingProfileListResponse,
  matterBillingRate,
  matterComplianceListResponse,
  matterDashboardSummary,
  matterPortfolioHealth,
  matterHearingFollowUp,
  matterHearingPortfolio,
  matterFileQAExportNoteResponse,
  matterFileQAHistoryResponse,
  matterFileQAResponse,
  litigationIntelligenceReviewMutationResponse,
  litigationIntelligenceReviewResponse,
  matterStrategyEntry,
  matterStrategyEntryList,
  matterTimelineResponse,
  matterTag,
  matterTagsList,
  mattersList,
  nextHearingHistoryResponse,
  mockHearingListResponse,
  mockHearingReadinessResponse,
  mockHearingSession,
  notificationRuleListResponse,
  notificationRuleRecord,
  outsideCounselWorkspace,
  platformCompanyProfitabilityResponse,
  platformEnrollmentsResponse,
  platformMarginAlertsResponse,
  platformOverviewResponse,
  platformProfitReportResponse,
  platformProviderEventsResponse,
  invoiceNumberPreviewResponse,
  providerOperationActionResponse,
  providerOperationListResponse,
  tenantDataGovernanceIntegrityReport,
  tenantLegalHoldSummary,
  tenantDataOperationDryRunListResponse,
  tenantDataOperationDryRunInput,
  tenantDataOperationTenantDryRunInput,
  tenantDataOperationDryRunRecord,
  tenantDataClassCatalogResponse,
  providerOperationReplayBatchResponse,
  providerOperationReplayPreviewResponse,
  providerCostProfileListResponse,
  providerCostProfileRecord,
  providerReadinessListResponse,
  tenantConnectorRegistryResponse,
  marginSimulationListResponse,
  marginSimulationRecord,
  marginReadinessResponse,
  mfaSecurityStatusResponse,
  mfaEnrollmentStartResponse,
  mfaEnrollmentVerifyResponse,
  mfaStepUpResponse,
  pineLabsUatReadinessResponse,
  productionBillingSignoffResponse,
  passwordResetReadinessResponse,
  secretRotationEvidenceListResponse,
  platformProductionReadinessResponse,
  financeListResponse,
  caseTrackingSupportMatrixTenantResponse,
  caseTrackingSupportMatrixAdminResponse,
  tenantEnterpriseReadinessResponse,
  mailboxConnectionRecord,
  mailboxConnectionStartResponse,
  googleWorkspaceReadinessTestResponse,
  googleWorkspaceTenantConfigurationResponse,
  googleDriveConnectionRecord,
  googleDriveConnectionStartResponse,
  googleDriveFileListResponse,
  googleDriveStatusResponse,
  driveCandidateListResponse,
  driveCandidateSyncResponse,
  driveSyncControlRecord,
  inboundEmailAliasListResponse,
  inboundEmailAliasRecord,
  inboundEmailEventListResponse,
  mailboxMessageReviewResponse,
  microsoft365ReadinessTestResponse,
  microsoft365TenantConfigurationResponse,
  notificationPreferenceResponse,
  phoneChannelAdminResponse,
  phoneContactStatusResponse,
  mailboxImportResponse,
  mailboxStatusResponse,
  mailboxWatchResponse,
  predictiveIntelligenceResponse,
  proceedingIntelligenceResponse,
  recommendation,
  recommendationList,
} from "./schemas";

export async function signIn(input: {
  email: string;
  password: string;
  companySlug: string;
}): Promise<AuthSession> {
  const data = await apiRequest<unknown>("/api/auth/login", {
    method: "POST",
    body: {
      email: input.email,
      password: input.password,
      company_slug: input.companySlug,
    },
    token: null,
  });
  return authSession.parse(data);
}
export async function bootstrapCompany(input: {
  companyName: string;
  companySlug: string;
  companyType: "law_firm" | "corporate_legal" | "solo";
  ownerFullName: string;
  ownerEmail: string;
  ownerPassword: string;
}): Promise<AuthSession> {
  const data = await apiRequest<unknown>("/api/bootstrap/company", {
    method: "POST",
    body: {
      company_name: input.companyName,
      company_slug: input.companySlug,
      company_type: input.companyType,
      owner_full_name: input.ownerFullName,
      owner_email: input.ownerEmail,
      owner_password: input.ownerPassword,
    },
    token: null,
  });
  return authSession.parse(data);
}

export async function fetchAuthContext(token?: string | null): Promise<AuthContext> {
  const data = await apiRequest<unknown>("/api/auth/me", { token });
  return authContext.parse(data);
}

export async function fetchAccountSecurity(): Promise<MFASecurityStatusResponse> {
  const data = await apiRequest<unknown>("/api/auth/security");
  return mfaSecurityStatusResponse.parse(data);
}

export async function startMfaEnrollment(): Promise<MFAEnrollmentStartResponse> {
  const data = await apiRequest<unknown>("/api/auth/mfa/enroll", {
    method: "POST",
    body: {},
  });
  return mfaEnrollmentStartResponse.parse(data);
}

export async function verifyMfaEnrollment(
  code: string,
): Promise<MFAEnrollmentVerifyResponse> {
  const data = await apiRequest<unknown>("/api/auth/mfa/enroll/verify", {
    method: "POST",
    body: { code },
  });
  return mfaEnrollmentVerifyResponse.parse(data);
}

export async function completeMfaStepUp(input: {
  code: string;
  purpose?: string;
  method?: "totp" | "recovery_code";
}): Promise<MFAStepUpResponse> {
  const data = await apiRequest<unknown>("/api/auth/mfa/step-up", {
    method: "POST",
    body: {
      code: input.code,
      purpose: input.purpose ?? "step_up",
      method: input.method ?? "totp",
    },
  });
  return mfaStepUpResponse.parse(data);
}

export async function regenerateMfaRecoveryCodes(): Promise<{ recovery_codes: string[] }> {
  return apiRequest("/api/auth/mfa/recovery-codes/regenerate", {
    method: "POST",
    body: {},
  });
}

export async function disableMfa(input: { code?: string | null; reason: string }): Promise<void> {
  await apiRequest("/api/auth/mfa/disable", {
    method: "POST",
    body: { code: input.code ?? null, reason: input.reason },
  });
}

export async function fetchForumCatalog(): Promise<ForumCatalogResponse> {
  const data = await apiRequest<unknown>("/api/courts/forum-catalog");
  return forumCatalogResponse.parse(data);
}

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
}): Promise<ForumCatalogAliasListResponse> {
  const query = new URLSearchParams();
  if (input?.q) query.set("q", input.q);
  if (input?.verification_status) {
    query.set("verification_status", input.verification_status);
  }
  if (input?.is_active !== undefined) {
    query.set("is_active", String(input.is_active));
  }
  query.set("limit", String(input?.limit ?? 100));
  const data = await apiRequest<unknown>(
    `/api/platform-admin/forum-aliases?${query}`,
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

export type MatterListParams = {
  /** One Matter by id through the wall-scoped list: absent when hidden, never audited as a denial. */
  id?: string;
  limit?: number;
  cursor?: string | null;
  q?: string;
  client_name?: string;
  opposing_party?: string;
  forum_level?: string;
  court_id?: string;
  status?: string;
  created_from?: string;
  created_to?: string;
  next_hearing_from?: string;
  next_hearing_to?: string;
  tag?: string;
  /** Matters carrying any of these tag slugs (sent comma-separated). */
  tags?: string[];
  has_stay?: boolean;
  min_claim_amount_minor?: number;
  max_claim_amount_minor?: number;
  /** Ask the server for every matching Matter's count (`total_count`). */
  include_total?: boolean;
};

export type MatterImportRowStatus =
  | "valid"
  | "invalid"
  | "duplicate"
  | "created"
  | "failed";
export type MatterImportJobStatus =
  | "validated"
  | "importing"
  | "completed"
  | "completed_with_errors"
  | "cancelled"
  | "failed"
  | "expired";

export type MatterImportForumCandidate = {
  forum_catalog_entry_id: string;
  name: string;
  state: string | null;
  district: string | null;
  city: string | null;
  lineage: string;
};

export type MatterImportRow = {
  id: string;
  row_number: number;
  status: MatterImportRowStatus;
  normalized: Record<string, unknown> & {
    forum_candidates?: MatterImportForumCandidate[];
  };
  errors: string[];
  created_matter_id: string | null;
};

export type MatterImportJob = {
  id: string;
  company_id: string;
  filename: string;
  content_type: string | null;
  manifest_format: "csv" | "xlsx" | "json";
  file_size_bytes: number;
  source_sha256: string;
  status: MatterImportJobStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  created_count: number;
  failed_count: number;
  validation_error_count: number;
  error_message: string | null;
  uploaded_by_membership_id: string | null;
  uploaded_by_name: string | null;
  uploaded_by_email: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  imported_at: string | null;
  cancelled_at: string | null;
  rows: MatterImportRow[];
};

export type MatterImportCommitResult = {
  job: MatterImportJob;
  created_matter_ids: string[];
};

export type MatterImportHistory = {
  imports: MatterImportJob[];
  total: number;
};

function appendMatterListParam(
  qs: URLSearchParams,
  key: keyof MatterListParams,
  value: MatterListParams[keyof MatterListParams],
) {
  if (value === undefined || value === null || value === "") return;
  qs.set(key, String(value));
}

export async function listMatters(
  params?: MatterListParams,
  options?: { signal?: AbortSignal },
): Promise<MattersList> {
  const qs = new URLSearchParams();
  appendMatterListParam(qs, "id", params?.id);
  appendMatterListParam(qs, "limit", params?.limit);
  appendMatterListParam(qs, "cursor", params?.cursor);
  appendMatterListParam(qs, "q", params?.q);
  appendMatterListParam(qs, "client_name", params?.client_name);
  appendMatterListParam(qs, "opposing_party", params?.opposing_party);
  appendMatterListParam(qs, "forum_level", params?.forum_level);
  appendMatterListParam(qs, "court_id", params?.court_id);
  appendMatterListParam(qs, "status", params?.status);
  appendMatterListParam(qs, "created_from", params?.created_from);
  appendMatterListParam(qs, "created_to", params?.created_to);
  appendMatterListParam(qs, "next_hearing_from", params?.next_hearing_from);
  appendMatterListParam(qs, "next_hearing_to", params?.next_hearing_to);
  appendMatterListParam(qs, "tag", params?.tag);
  if (params?.tags && params.tags.length > 0) qs.set("tags", params.tags.join(","));
  appendMatterListParam(qs, "has_stay", params?.has_stay);
  appendMatterListParam(qs, "min_claim_amount_minor", params?.min_claim_amount_minor);
  appendMatterListParam(qs, "max_claim_amount_minor", params?.max_claim_amount_minor);
  if (params?.include_total) qs.set("include_total", "true");
  const path = qs.toString() ? `/api/matters/?${qs.toString()}` : "/api/matters/";
  const data = options?.signal
    ? await apiRequest<unknown>(path, { signal: options.signal })
    : await apiRequest<unknown>(path);
  return mattersList.parse(data);
}

export type MatterBulkUpdateRow = {
  row_number: number;
  matter_id: string | null;
  matter_code: string | null;
  status: "valid" | "invalid" | "unchanged" | "changed" | "applied" | "failed";
  errors: string[];
  changes: Record<string, { old: unknown; new: unknown }>;
  expected_updated_at?: string | null;
};

export type MatterBulkUpdateResult = {
  preview_token: string;
  total_rows?: number;
  valid_rows?: number;
  skipped_rows?: number;
  summary?: {
    total_rows: number;
    matched_rows: number;
    changed_rows: number;
    unchanged_rows: number;
    invalid_rows: number;
  };
  applied_rows?: number;
  failed_rows?: number;
  operation_id?: string;
  headers?: string[];
  rows: MatterBulkUpdateRow[];
};

export type MatterBulkUpdateOperation = {
  id: string;
  filename: string;
  format: "csv" | "xlsx";
  status: "completed" | "completed_with_errors" | "stale";
  total_rows: number;
  valid_rows: number;
  changed_rows: number;
  invalid_rows: number;
  applied_rows: number;
  skipped_rows: number;
  failed_rows: number;
  rows: Array<{
    row_number: number;
    matter_code: string | null;
    status: "invalid" | "unchanged" | "applied" | "failed" | "redacted";
    errors: string[];
    changed_fields: string[];
  }>;
  uploader_membership_id: string | null;
  uploader_name: string | null;
  uploader_email: string | null;
  created_at: string;
};

export async function downloadMatterBulkUpdateTemplate(
  format: "csv" | "xlsx",
): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `/api/matters/bulk-update/template?format=${format}`,
  );
  return blob;
}

export async function listMatterBulkUpdateHistory(
  limit = 50,
): Promise<{ operations: MatterBulkUpdateOperation[]; total: number }> {
  return apiRequest(`/api/matters/bulk-update/history?limit=${limit}`);
}

export async function previewMatterBulkUpdate(file: File): Promise<MatterBulkUpdateResult> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<MatterBulkUpdateResult>("/api/matters/bulk-update/preview", {
    method: "POST",
    body,
  });
}

export async function applyMatterBulkUpdate(input: {
  file: File;
  previewToken: string;
}): Promise<MatterBulkUpdateResult> {
  const body = new FormData();
  body.append("file", input.file);
  body.append("preview_token", input.previewToken);
  return apiRequest<MatterBulkUpdateResult>("/api/matters/bulk-update/apply", {
    method: "POST",
    body,
  });
}

export async function fetchMatterDashboardSummary(params?: {
  upcoming_limit?: number;
  recent_limit?: number;
}): Promise<MatterDashboardSummary> {
  const qs = new URLSearchParams();
  if (params?.upcoming_limit) qs.set("upcoming_limit", String(params.upcoming_limit));
  if (params?.recent_limit) qs.set("recent_limit", String(params.recent_limit));
  const path = qs.toString()
    ? `/api/matters/dashboard-summary?${qs.toString()}`
    : "/api/matters/dashboard-summary";
  const data = await apiRequest<unknown>(path);
  return matterDashboardSummary.parse(data);
}

export async function fetchMatterPortfolioHealth(): Promise<MatterPortfolioHealth> {
  const data = await apiRequest<unknown>("/api/matters/portfolio-health");
  return matterPortfolioHealth.parse(data);
}

export async function fetchMatterHearingPortfolio(params?: {
  date?: string;
  /** Only hearings on or after the workspace's calendar day (ignored with `date`). */
  upcoming?: boolean;
  limit?: number;
}): Promise<MatterHearingPortfolio> {
  const qs = new URLSearchParams();
  if (params?.date) qs.set("date", params.date);
  if (params?.upcoming) qs.set("upcoming", "true");
  if (params?.limit) qs.set("limit", String(params.limit));
  const path = qs.toString()
    ? `/api/matters/hearing-portfolio?${qs.toString()}`
    : "/api/matters/hearing-portfolio";
  const data = await apiRequest<unknown>(path);
  return matterHearingPortfolio.parse(data);
}

export async function fetchMatterHearingFollowUp(params?: {
  limit?: number;
  /** Rows to skip in each returned queue. */
  offset?: number;
  /** Read one queue's rows only; both counts are always returned. */
  queue?: "overdue" | "missing_date";
}): Promise<MatterHearingFollowUp> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.offset) qs.set("offset", String(params.offset));
  if (params?.queue) qs.set("queue", params.queue);
  const path = qs.toString()
    ? `/api/matters/hearing-follow-up?${qs.toString()}`
    : "/api/matters/hearing-follow-up";
  const data = await apiRequest<unknown>(path);
  return matterHearingFollowUp.parse(data);
}

export async function listMatterTags(): Promise<MatterTagsList> {
  const data = await apiRequest<unknown>("/api/matter-tags/");
  return matterTagsList.parse(data);
}

/** Create a tenant tag (owners and admins: `matter_access:manage`). */
export async function createMatterTag(input: { name: string }): Promise<MatterTag> {
  const data = await apiRequest<unknown>("/api/matter-tags/", {
    method: "POST",
    body: { name: input.name },
  });
  return matterTag.parse(data);
}

/** Members the Matter save accepts as responsible lawyer (Matter editors). */
export async function fetchResponsibleLawyerCandidates(
  matterId: string,
): Promise<{ matter_id: string; membership_ids: string[] }> {
  return apiRequest<{ matter_id: string; membership_ids: string[] }>(
    `/api/matters/${encodeURIComponent(matterId)}/responsible-lawyer-candidates`,
  );
}

/** Rename a tenant tag (owners and admins). Its slug follows the name. */
export async function renameMatterTag(input: { tagId: string; name: string }): Promise<MatterTag> {
  const data = await apiRequest<unknown>(`/api/matter-tags/${encodeURIComponent(input.tagId)}`, {
    method: "PATCH",
    body: { name: input.name },
  });
  return matterTag.parse(data);
}

/** Delete a tenant tag and its assignments (owners and admins). */
export async function deleteMatterTag(tagId: string): Promise<void> {
  await apiRequest<unknown>(`/api/matter-tags/${encodeURIComponent(tagId)}`, { method: "DELETE" });
}

/** Attach an existing tag to one Matter (Matter editors). Idempotent. */
export async function assignMatterTag(input: { matterId: string; tagId: string }): Promise<void> {
  await apiRequest<unknown>(`/api/matters/${encodeURIComponent(input.matterId)}/tags`, {
    method: "POST",
    body: { tag_id: input.tagId, source: "manual" },
  });
}

/** Detach a tag from one Matter (Matter editors). */
export async function removeMatterTag(input: { matterId: string; tagId: string }): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${encodeURIComponent(input.matterId)}/tags/${encodeURIComponent(input.tagId)}`,
    { method: "DELETE" },
  );
}

export async function bulkAssignMatterTag(input: {
  matterIds: string[];
  tagId: string;
}): Promise<{ assigned_count: number; skipped_count: number }> {
  return apiRequest<{ assigned_count: number; skipped_count: number }>(
    "/api/matters/bulk-tags",
    {
      method: "POST",
      body: {
        matter_ids: input.matterIds,
        tag_id: input.tagId,
        source: "bulk",
      },
    },
  );
}

export async function fetchMatter(matterId: string): Promise<Matter> {
  const data = await apiRequest<unknown>(`/api/matters/${matterId}`);
  return matter.parse(data);
}

export async function fetchMatterTimeline(input: {
  matterId: string;
  sort?: "asc" | "desc";
  type?: string;
  cursor?: string | null;
  limit?: number;
}): Promise<MatterTimelineResponse> {
  const qs = new URLSearchParams();
  if (input.sort) qs.set("sort", input.sort);
  if (input.type && input.type !== "all") qs.set("types", input.type);
  if (input.cursor) qs.set("cursor", input.cursor);
  if (input.limit) qs.set("limit", String(input.limit));
  const path = `/api/matters/${input.matterId}/timeline${
    qs.toString() ? `?${qs.toString()}` : ""
  }`;
  const data = await apiRequest<unknown>(path);
  return matterTimelineResponse.parse(data);
}

export async function askMatterFileQuestion(input: {
  matterId: string;
  question: string;
  answerMode?: MatterFileQAAnswerMode;
  analysisLanguage?: MatterFileQAAnalysisLanguage;
  documentTypeFilter?: string[] | null;
  limit?: number;
}): Promise<MatterFileQAResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/ai/matters/${matterId}/file-qa`, {
    method: "POST",
    body: {
      question: input.question,
      answer_mode: input.answerMode ?? "direct",
      analysis_language: input.analysisLanguage ?? "en",
      document_type_filter: input.documentTypeFilter ?? null,
      limit: input.limit ?? 8,
    },
  });
  return matterFileQAResponse.parse(data);
}

export async function fetchMatterFileQAHistory(input: {
  matterId: string;
}): Promise<MatterFileQAHistoryResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/ai/matters/${matterId}/file-qa/history`);
  return matterFileQAHistoryResponse.parse(data);
}

export async function exportMatterFileQANote(input: {
  matterId: string;
  entryId: string;
}): Promise<MatterFileQAExportNoteResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const entryId = encodeURIComponent(input.entryId);
  const data = await apiRequest<unknown>(
    `/api/ai/matters/${matterId}/file-qa/${entryId}/export-note`,
    { method: "POST" },
  );
  return matterFileQAExportNoteResponse.parse(data);
}

export async function fetchProceedingIntelligence(input: {
  matterId: string;
}): Promise<ProceedingIntelligenceResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/proceeding-intelligence`,
  );
  return proceedingIntelligenceResponse.parse(data);
}

export async function fetchLitigationIntelligenceReview(input: {
  matterId: string;
}): Promise<LitigationIntelligenceReviewResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/litigation-intelligence/review`,
  );
  return litigationIntelligenceReviewResponse.parse(data);
}

export async function mutateLitigationIntelligenceReviewItem(input: {
  matterId: string;
  itemId: string;
  itemType: LitigationIntelligenceReviewItem["item_type"];
  action: LitigationIntelligenceReviewAction;
  note?: string | null;
}): Promise<LitigationIntelligenceReviewMutationResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/litigation-intelligence/review/actions`,
    {
      method: "POST",
      body: {
        item_id: input.itemId,
        item_type: input.itemType,
        action: input.action,
        note: input.note ?? null,
      },
    },
  );
  return litigationIntelligenceReviewMutationResponse.parse(data);
}

export async function fetchLegalKnowledgeGraph(input: {
  matterId: string;
}): Promise<LegalKnowledgeGraphResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/legal-knowledge-graph`,
  );
  return legalKnowledgeGraphResponse.parse(data);
}

export async function materializeLegalKnowledgeGraph(input: {
  matterId: string;
}): Promise<LegalKnowledgeGraphResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/legal-knowledge-graph/materialize`,
    { method: "POST", body: {} },
  );
  return legalKnowledgeGraphResponse.parse(data);
}

export async function fetchAffidavitIntelligence(input: {
  matterId: string;
}): Promise<AffidavitIntelligenceResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/affidavit-intelligence`,
  );
  return affidavitIntelligenceResponse.parse(data);
}

export async function analyzeAffidavitIntelligence(input: {
  matterId: string;
  attachmentId: string;
}): Promise<AffidavitIntelligenceResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const attachmentId = encodeURIComponent(input.attachmentId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/attachments/${attachmentId}/affidavit-intelligence/analyze`,
    { method: "POST", body: {} },
  );
  return affidavitIntelligenceResponse.parse(data);
}

export async function fetchMockHearings(input: {
  matterId: string;
}): Promise<MockHearingListResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/mock-hearings`);
  return mockHearingListResponse.parse(data);
}

export async function fetchMockHearingReadiness(input: {
  matterId: string;
}): Promise<MockHearingReadinessResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/mock-hearing-readiness`);
  return mockHearingReadinessResponse.parse(data);
}

export async function startMockHearing(input: {
  matterId: string;
  mode?: "client_preparation" | "counsel_practice" | "witness_preparation";
  participantLabel?: string | null;
  maxQuestions?: number;
}): Promise<MockHearingSession> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/mock-hearings`, {
    method: "POST",
    body: {
      mode: input.mode ?? "client_preparation",
      participant_label: input.participantLabel ?? null,
      max_questions: input.maxQuestions ?? 8,
    },
  });
  return mockHearingSession.parse(data);
}

export async function submitMockHearingResponse(input: {
  matterId: string;
  sessionId: string;
  questionId?: string | null;
  responseText: string;
  elapsedSeconds?: number | null;
}): Promise<MockHearingSession> {
  const matterId = encodeURIComponent(input.matterId);
  const sessionId = encodeURIComponent(input.sessionId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/mock-hearings/${sessionId}/responses`,
    {
      method: "POST",
      body: {
        question_id: input.questionId ?? null,
        response_text: input.responseText,
        elapsed_seconds: input.elapsedSeconds ?? null,
      },
    },
  );
  return mockHearingSession.parse(data);
}

export async function completeMockHearing(input: {
  matterId: string;
  sessionId: string;
}): Promise<MockHearingSession> {
  const matterId = encodeURIComponent(input.matterId);
  const sessionId = encodeURIComponent(input.sessionId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/mock-hearings/${sessionId}/complete`,
    { method: "POST", body: {} },
  );
  return mockHearingSession.parse(data);
}

export async function fetchHearingCoach(input: {
  matterId: string;
}): Promise<HearingCoachStatusResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/hearing-coach`);
  return hearingCoachStatusResponse.parse(data);
}

export async function generateHearingCoach(input: {
  matterId: string;
  sessionId: string;
  acknowledged: boolean;
}): Promise<HearingCoachReportResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const sessionId = encodeURIComponent(input.sessionId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/mock-hearings/${sessionId}/coach`,
    {
      method: "POST",
      body: {
        acknowledged: input.acknowledged,
      },
    },
  );
  return hearingCoachReportResponse.parse(data);
}

// Phase C-3c (MOD-TS-016, 2026-04-25): toggle the per-matter
// outside-counsel cross-visibility flag. Backend gates on
// matters:edit capability and writes an audit row.
export async function setMatterOcCrossVisibility(
  matterId: string,
  enabled: boolean,
  expectedUpdatedAt: string,
): Promise<Matter> {
  const data = await apiRequest<unknown>(`/api/matters/${matterId}`, {
    method: "PATCH",
    body: {
      oc_cross_visibility_enabled: enabled,
      expected_updated_at: expectedUpdatedAt,
    },
  });
  return matter.parse(data);
}


// BAAD-001 slice 4 (Sprint P5, 2026-04-25). Bench strategy context
// for the appeal-drafting flow. Read-only; auth + tenancy gated by
// the matters route. Used by the BenchContextCard component on the
// drafting stepper.
export type BenchContextJudgeCandidate = {
  judge_id: string;
  full_name: string;
  structured_authority_count: number;
  fallback_authority_count: number;
};

export type BenchContextCitableAuthority = {
  id: string;
  title: string;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  bench_name: string | null;
  forum_level: string | null;
  structured_match: boolean;
};

export type BenchContextPracticeAreaPattern = {
  area: string;
  authority_count: number;
  sample_authority_ids: string[];
};

export type BenchContextRecurringTest = {
  phrase: string;
  occurrences: number;
  sample_authority_ids: string[];
};

export type BenchContextCitedAuthority = {
  citation: string;
  occurrences: number;
};

export type BenchSpecificAuthority = {
  id: string;
  title: string;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  bench_name: string | null;
  forum_level: string | null;
  matched_judge_ids: string[];
  // 'practice_area' = selected because it matches the matter's
  // practice area (advocate-bias positive selection per PRD §2.1).
  // 'general' = on-bench but not specifically aligned.
  relevance: "practice_area" | "general";
};

export type BenchStrategyContext = {
  matter_id: string;
  court_name: string | null;
  structured_match_coverage_percent: number;
  context_quality: "none" | "low" | "medium" | "high";
  judge_candidates: BenchContextJudgeCandidate[];
  similar_authorities: BenchContextCitableAuthority[];
  practice_area_patterns: BenchContextPracticeAreaPattern[];
  recurring_tests: BenchContextRecurringTest[];
  authorities_frequently_cited: BenchContextCitedAuthority[];
  drafting_cautions: string[];
  unsupported_gaps: string[];
  // Slice C (MOD-TS-001-D, 2026-04-25). Bench-specific block.
  // Empty when no upcoming listing exists OR the listing's bench
  // hasn't been resolved (judges_json IS NULL).
  bench_specific_authorities?: BenchSpecificAuthority[];
  bench_specific_limitation_note?: string | null;
  next_listing_id?: string | null;
  // PG-107 (2026-05-01). Tenant policy gate.
  mode?: "evidence_only" | "predictive";
  disclaimer?: string | null;
  // PG-107 v2 (2026-05-01). Descriptive stats; only when predictive
  // mode + sample_size ≥5.
  predictive_summary?: {
    sample_size: number;
    favorable_count: number;
    adverse_count: number;
    neutral_count: number;
    top_outcome_label: string | null;
    practice_area_key: string;
  } | null;
};

export async function fetchBenchStrategyContext(
  matterId: string,
): Promise<BenchStrategyContext> {
  return apiRequest<BenchStrategyContext>(
    `/api/matters/${matterId}/bench-strategy-context`,
  );
}


// MOD-TS-018 (2026-04-26). Bench-Strategy Phase 4 panel.
// Surfaces L-A/L-B/L-C analysis layers as a tenant-scoped read.
// Citation-grounded view first; predictive surfaces (judge tendencies)
// land when L-E (outcome classification) ships.

export type BenchStrategyAuthority = {
  authority_id: string;
  title: string | null;
  citation_count: number;
  last_year: number | null;
  sample_judgment_id: string | null;
};

export type BenchStrategyStatute = {
  statute_section_id: string;
  statute_id: string;
  section_number: string;
  section_label: string | null;
  citation_count: number;
  last_year: number | null;
  sample_judgment_id: string | null;
};

export type BenchStrategy = {
  matter_id: string;
  bench_judge_ids: string[];
  total_decisions_indexed: number;
  evidence_quality: "strong" | "partial" | "weak" | "insufficient" | string;
  top_authorities: BenchStrategyAuthority[];
  top_statute_sections: BenchStrategyStatute[];
  disclaimer: string;
};

export async function fetchBenchStrategy(
  matterId: string,
  opts?: { authorityLimit?: number; statuteLimit?: number; signal?: AbortSignal },
): Promise<BenchStrategy> {
  const params = new URLSearchParams();
  if (opts?.authorityLimit) params.set("authority_limit", String(opts.authorityLimit));
  if (opts?.statuteLimit) params.set("statute_limit", String(opts.statuteLimit));
  const qs = params.toString();
  return apiRequest<BenchStrategy>(
    `/api/matters/${matterId}/bench-strategy${qs ? `?${qs}` : ""}`,
    { signal: opts?.signal },
  );
}

export async function fetchPredictiveIntelligence(
  matterId: string,
): Promise<PredictiveIntelligenceResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/predictive-intelligence`,
  );
  return predictiveIntelligenceResponse.parse(data);
}


// MOD-TS-001-A (Sprint P, 2026-04-25). Appeal Strength Analyzer.
// Per-ground argument-completeness analysis on an appeal_memorandum
// draft. Frame: argument completeness, NOT outcome prediction.

export type AppealStrengthAuthorityRef = {
  citation: string;
  resolved_authority_id: string | null;
  title: string | null;
  forum_level: string | null;
  strength_label: "binding" | "peer" | "persuasive" | "unknown";
};

export type AppealStrengthGround = {
  ordinal: number;
  summary: string;
  citation_coverage: "supported" | "partial" | "uncited";
  supporting_authorities: AppealStrengthAuthorityRef[];
  bench_history_match_count: number;
  suggestions: string[];
};

export type AppealStrengthReport = {
  matter_id: string;
  draft_id: string | null;
  overall_strength: "strong" | "moderate" | "weak";
  bench_context_quality: "none" | "low" | "medium" | "high";
  has_draft: boolean;
  ground_assessments: AppealStrengthGround[];
  weak_evidence_paths: string[];
  recommended_edits: string[];
  // PG-107 (2026-05-01). Tenant policy gate.
  mode?: "evidence_only" | "predictive";
  disclaimer?: string | null;
};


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

export async function getStorageGovernance(): Promise<FirmStorageUsageSummary> {
  return apiRequest<FirmStorageUsageSummary>("/api/admin/storage-governance");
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
}): Promise<AITokenGovernanceSummary> {
  const qs = new URLSearchParams();
  if (input?.since) qs.set("since", input.since);
  if (input?.until) qs.set("until", input.until);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest<AITokenGovernanceSummary>(
    `/api/admin/ai-token-governance${suffix}`,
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

export async function getTenantAIPolicy(): Promise<TenantAIPolicy> {
  return apiRequest<TenantAIPolicy>("/api/admin/tenant-ai-policy");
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

export async function fetchAppealStrength(
  matterId: string,
  draftId?: string,
): Promise<AppealStrengthReport> {
  const qs = draftId ? `?draft_id=${encodeURIComponent(draftId)}` : "";
  return apiRequest<AppealStrengthReport>(
    `/api/matters/${matterId}/appeal-strength${qs}`,
  );
}

// Strict Ledger #5 (BUG-013 in-app visibility, 2026-04-22):
// per-matter reminder rows the matter cockpit Hearings tab shows
// alongside each hearing. Mirrors the admin notifications data
// but matter-scoped + visible to anyone with `matters:read`.
export type MatterReminderRecord = {
  id: string;
  hearing_id: string;
  recipient_email: string | null;
  channel: string;
  status: "queued" | "sent" | "delivered" | "failed" | "cancelled";
  scheduled_for: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  last_error: string | null;
  attempts: number;
};

export type MatterRemindersResponse = {
  matter_id: string;
  reminders: MatterReminderRecord[];
};

export async function listMatterReminders(
  matterId: string,
): Promise<MatterRemindersResponse> {
  return apiRequest<MatterRemindersResponse>(
    `/api/matters/${matterId}/reminders`,
  );
}


// Pre-submit guard for the intake → matter promotion dialog
// (BUG-021 / Strict Ledger #3). Returns whether the matter_code is
// free in the current tenant + a one-click suggestion when taken.
// Intentionally minimal contract — `available` is the only field
// the UI must branch on; `suggestion` and `reason` are display-only.
export type MatterCodeAvailability = {
  available: boolean;
  normalised: string;
  suggestion: string | null;
  reason: string | null;
};

export async function checkMatterCodeAvailable(
  code: string,
): Promise<MatterCodeAvailability> {
  const params = new URLSearchParams({ code });
  return apiRequest<MatterCodeAvailability>(
    `/api/matters/code-available?${params.toString()}`,
  );
}

export async function fetchMatterWorkspace(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<unknown> {
  return apiRequest<unknown>(`/api/matters/${matterId}/workspace`, {
    signal: options?.signal,
  });
}

export type MatterTaskRecord = {
  id: string;
  matter_id: string;
  created_by_membership_id: string | null;
  created_by_name: string | null;
  owner_membership_id: string | null;
  owner_name: string | null;
  title: string;
  description: string | null;
  due_on: string | null;
  status: "todo" | "in_progress" | "blocked" | "completed" | "cancelled";
  priority: "low" | "medium" | "high" | "urgent";
  source_type: "user" | "proceeding_intelligence";
  source_ref_id: string | null;
  source_label: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type MatterTaskCreateInput = {
  title: string;
  description?: string | null;
  owner_membership_id?: string | null;
  due_on?: string | null;
  status?: "todo" | "in_progress" | "blocked" | "completed";
  priority?: MatterTaskRecord["priority"];
};

export type MatterTaskUpdateInput = Partial<MatterTaskCreateInput>;

export type MatterTaskListResponse = {
  matter_id: string;
  tasks: MatterTaskRecord[];
};

export async function listMatterTasks(
  matterId: string,
  options: { includeCompleted?: boolean } = {},
): Promise<MatterTaskListResponse> {
  const params = new URLSearchParams();
  if (options.includeCompleted !== undefined) {
    params.set("include_completed", String(options.includeCompleted));
  }
  const qs = params.toString();
  return apiRequest<MatterTaskListResponse>(
    `/api/matters/${matterId}/tasks${qs ? `?${qs}` : ""}`,
  );
}

export async function createMatterTask(
  matterId: string,
  input: MatterTaskCreateInput,
): Promise<MatterTaskRecord> {
  return apiRequest<MatterTaskRecord>(`/api/matters/${matterId}/tasks`, {
    method: "POST",
    body: input,
  });
}

export async function updateMatterTask(
  matterId: string,
  taskId: string,
  input: MatterTaskUpdateInput,
): Promise<MatterTaskRecord> {
  return apiRequest<MatterTaskRecord>(`/api/matters/${matterId}/tasks/${taskId}`, {
    method: "PATCH",
    body: input,
  });
}

export type MatterDeadlineRecord = {
  id: string;
  matter_id: string;
  source: string;
  kind: string;
  title: string;
  notes: string | null;
  due_on: string;
  status: "open" | "done" | "cancelled" | "missed";
  assignee_membership_id: string | null;
  source_ref_type: string | null;
  source_ref_id: string | null;
  created_by_membership_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type MatterDeadlineCreateInput = {
  source?: "custom";
  kind?: string;
  title: string;
  notes?: string | null;
  due_on: string;
  assignee_membership_id?: string | null;
};

export type MatterDeadlineUpdateInput = {
  title?: string;
  notes?: string | null;
  due_on?: string;
  status?: MatterDeadlineRecord["status"];
  assignee_membership_id?: string | null;
};

export type MatterDeadlineListResponse = {
  matter_id: string;
  deadlines: MatterDeadlineRecord[];
};

export async function listMatterDeadlines(
  matterId: string,
  options: { includeDone?: boolean } = {},
): Promise<MatterDeadlineListResponse> {
  const params = new URLSearchParams();
  if (options.includeDone !== undefined) {
    params.set("include_done", String(options.includeDone));
  }
  const qs = params.toString();
  return apiRequest<MatterDeadlineListResponse>(
    `/api/matters/${matterId}/deadlines${qs ? `?${qs}` : ""}`,
  );
}

export async function createMatterDeadline(
  matterId: string,
  input: MatterDeadlineCreateInput,
): Promise<MatterDeadlineRecord> {
  return apiRequest<MatterDeadlineRecord>(`/api/matters/${matterId}/deadlines`, {
    method: "POST",
    body: input,
  });
}

export async function updateMatterDeadline(
  matterId: string,
  deadlineId: string,
  input: MatterDeadlineUpdateInput,
): Promise<MatterDeadlineRecord> {
  return apiRequest<MatterDeadlineRecord>(
    `/api/matters/${matterId}/deadlines/${deadlineId}`,
    {
      method: "PATCH",
      body: input,
    },
  );
}

export type MatterAuditFilters = {
  since?: string;
  until?: string;
  actor?: string;
  action?: string;
  keyword?: string;
  limit?: number;
  offset?: number;
};

function matterAuditParams(filters?: MatterAuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (!filters) return params;
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  return params;
}

export async function listMatterAuditEvents(
  matterId: string,
  filters?: MatterAuditFilters,
): Promise<MatterAuditList> {
  const params = matterAuditParams(filters);
  const query = params.toString();
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/audit-events${query ? `?${query}` : ""}`,
  );
  return matterAuditList.parse(data);
}

export function matterAuditExportUrl(
  matterId: string,
  filters?: MatterAuditFilters & { format?: "jsonl" | "csv" },
): string {
  const params = matterAuditParams(filters);
  params.set("format", filters?.format ?? "jsonl");
  return `${API_BASE_URL}/api/matters/${matterId}/audit-events/export?${params.toString()}`;
}

export async function listRecommendations(matterId: string): Promise<RecommendationList> {
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/recommendations`);
  return recommendationList.parse(data);
}

export async function generateRecommendation(input: {
  matterId: string;
  type: RecommendationType;
  recommendationContext?: RecommendationObjectiveContext | null;
  customGoal?: string | null;
  lawyerThinking?: string | null;
}): Promise<Recommendation> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/recommendations`,
    {
      method: "POST",
      body: {
        type: input.type,
        recommendation_context: input.recommendationContext ?? null,
        custom_goal: input.customGoal ?? null,
        lawyer_thinking: input.lawyerThinking ?? null,
      },
    },
  );
  return recommendation.parse(data);
}

export async function recordRecommendationDecision(input: {
  recommendationId: string;
  decision: DecisionKind;
  selectedOptionIndex?: number | null;
  notes?: string | null;
}): Promise<Recommendation> {
  const data = await apiRequest<unknown>(
    `/api/recommendations/${input.recommendationId}/decisions`,
    {
      method: "POST",
      body: {
        decision: input.decision,
        selected_option_index: input.selectedOptionIndex ?? null,
        notes: input.notes ?? null,
      },
    },
  );
  return recommendation.parse(data);
}

export type MatterStrategyEntryInput = {
  title: string;
  body: string;
  entry_type?: MatterStrategyEntryType;
  status?: MatterStrategyEntryStatus;
  owner_membership_id?: string | null;
  source_recommendation_id?: string | null;
};

export async function listStrategyEntries(
  matterId: string,
): Promise<MatterStrategyEntryList> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/strategy-entries`,
  );
  return matterStrategyEntryList.parse(data);
}

export async function createStrategyEntry(input: {
  matterId: string;
  entry: MatterStrategyEntryInput;
}): Promise<MatterStrategyEntry> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/strategy-entries`,
    { method: "POST", body: input.entry },
  );
  return matterStrategyEntry.parse(data);
}

export async function updateStrategyEntry(input: {
  matterId: string;
  entryId: string;
  entry: Partial<MatterStrategyEntryInput>;
}): Promise<MatterStrategyEntry> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/strategy-entries/${input.entryId}`,
    { method: "PATCH", body: input.entry },
  );
  return matterStrategyEntry.parse(data);
}

export async function deleteStrategyEntry(input: {
  matterId: string;
  entryId: string;
}): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${input.matterId}/strategy-entries/${input.entryId}`,
    { method: "DELETE" },
  );
}

export async function listContracts(
  params?: { limit?: number; cursor?: string | null; q?: string; include_total?: boolean },
): Promise<ContractsList> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.q) qs.set("q", params.q);
  if (params?.include_total) qs.set("include_total", "true");
  const path = qs.toString() ? `/api/contracts/?${qs.toString()}` : "/api/contracts/";
  const data = await apiRequest<unknown>(path);
  return contractsList.parse(data);
}

export async function fetchOutsideCounselWorkspace(): Promise<OutsideCounselWorkspace> {
  const data = await apiRequest<unknown>("/api/outside-counsel/workspace");
  return outsideCounselWorkspace.parse(data);
}

// --- Outside counsel mutations (BG-016) ---
// Mirrors the backend's CAPABILITY_ROLES:
//   outside_counsel:manage — create/edit profile, assign, record spend
//   outside_counsel:recommend — fetch recommendations

// Hari-BUG-018/023 (2026-04-22): these MUST match the backend
// StrEnums in apps/api/src/caseops_api/db/models.py exactly. The
// drift map (now closed):
//   panel: prior had on_hold + archived (neither in backend)
//   assignment: prior had declined + completed (neither in backend)
//                 and was missing active + closed (both canonical)
// schemas.test.ts pins these so a future drift fails CI loudly.
export type OutsideCounselPanelStatus =
  | "active"
  | "preferred"
  | "inactive";

export type OutsideCounselAssignmentStatus =
  | "proposed"
  | "approved"
  | "active"
  | "closed";

export type OutsideCounselSpendStatus =
  | "submitted"
  | "approved"
  | "partially_approved"
  | "disputed"
  | "paid";

export async function createOutsideCounselProfile(input: {
  name: string;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
  primaryContactPhone?: string | null;
  firmCity?: string | null;
  jurisdictions?: string[];
  practiceAreas?: string[];
  panelStatus?: OutsideCounselPanelStatus;
  internalNotes?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/outside-counsel/profiles", {
    method: "POST",
    body: {
      name: input.name,
      primary_contact_name: input.primaryContactName ?? null,
      primary_contact_email: input.primaryContactEmail ?? null,
      primary_contact_phone: input.primaryContactPhone ?? null,
      firm_city: input.firmCity ?? null,
      jurisdictions: input.jurisdictions ?? [],
      practice_areas: input.practiceAreas ?? [],
      panel_status: input.panelStatus ?? "active",
      internal_notes: input.internalNotes ?? null,
    },
  });
}

export async function updateOutsideCounselProfile(input: {
  counselId: string;
  patch: {
    name?: string;
    primaryContactName?: string | null;
    primaryContactEmail?: string | null;
    primaryContactPhone?: string | null;
    firmCity?: string | null;
    jurisdictions?: string[] | null;
    practiceAreas?: string[] | null;
    panelStatus?: OutsideCounselPanelStatus;
    internalNotes?: string | null;
  };
}): Promise<unknown> {
  return apiRequest<unknown>(`/api/outside-counsel/profiles/${input.counselId}`, {
    method: "PATCH",
    body: {
      name: input.patch.name,
      primary_contact_name: input.patch.primaryContactName,
      primary_contact_email: input.patch.primaryContactEmail,
      primary_contact_phone: input.patch.primaryContactPhone,
      firm_city: input.patch.firmCity,
      jurisdictions: input.patch.jurisdictions,
      practice_areas: input.patch.practiceAreas,
      panel_status: input.patch.panelStatus,
      internal_notes: input.patch.internalNotes,
    },
  });
}

export async function createOutsideCounselAssignment(input: {
  matterId: string;
  counselId: string;
  roleSummary?: string | null;
  budgetAmountMinor?: number | null;
  currency?: string;
  status?: OutsideCounselAssignmentStatus;
  internalNotes?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/outside-counsel/assignments", {
    method: "POST",
    body: {
      matter_id: input.matterId,
      counsel_id: input.counselId,
      role_summary: input.roleSummary ?? null,
      budget_amount_minor: input.budgetAmountMinor ?? null,
      currency: input.currency ?? "INR",
      status: input.status ?? "approved",
      internal_notes: input.internalNotes ?? null,
    },
  });
}

export async function createOutsideCounselSpendRecord(input: {
  matterId: string;
  counselId: string;
  assignmentId?: string | null;
  invoiceReference?: string | null;
  stageLabel?: string | null;
  description: string;
  currency?: string;
  amountMinor: number;
  approvedAmountMinor?: number | null;
  status?: OutsideCounselSpendStatus;
  billedOn?: string | null;
  dueOn?: string | null;
  paidOn?: string | null;
  notes?: string | null;
}): Promise<unknown> {
  // Backend route is /spend-records (apps/api/.../routes/outside_counsel.py).
  // The prior path /spend was a 404 in production — adjacent-path
  // bug discovered during the BUG-018/023 schema audit on 2026-04-22.
  return apiRequest<unknown>("/api/outside-counsel/spend-records", {
    method: "POST",
    body: {
      matter_id: input.matterId,
      counsel_id: input.counselId,
      assignment_id: input.assignmentId ?? null,
      invoice_reference: input.invoiceReference ?? null,
      stage_label: input.stageLabel ?? null,
      description: input.description,
      currency: input.currency ?? "INR",
      amount_minor: input.amountMinor,
      approved_amount_minor: input.approvedAmountMinor ?? null,
      status: input.status ?? "submitted",
      billed_on: input.billedOn ?? null,
      due_on: input.dueOn ?? null,
      paid_on: input.paidOn ?? null,
      notes: input.notes ?? null,
    },
  });
}

export async function updateOutsideCounselSpendRecord(input: {
  spendRecordId: string;
  patch: {
    assignmentId?: string | null;
    invoiceReference?: string | null;
    stageLabel?: string | null;
    description?: string | null;
    currency?: string | null;
    amountMinor?: number | null;
    approvedAmountMinor?: number | null;
    status?: OutsideCounselSpendStatus | null;
    billedOn?: string | null;
    dueOn?: string | null;
    paidOn?: string | null;
    notes?: string | null;
  };
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/outside-counsel/spend-records/${input.spendRecordId}`,
    {
      method: "PATCH",
      body: {
        assignment_id: input.patch.assignmentId,
        invoice_reference: input.patch.invoiceReference,
        stage_label: input.patch.stageLabel,
        description: input.patch.description,
        currency: input.patch.currency,
        amount_minor: input.patch.amountMinor,
        approved_amount_minor: input.patch.approvedAmountMinor,
        status: input.patch.status,
        billed_on: input.patch.billedOn,
        due_on: input.patch.dueOn,
        paid_on: input.patch.paidOn,
        notes: input.patch.notes,
      },
    },
  );
}

// --- Outside counsel recommendations (BG-016 follow-up) ---
// Backend: POST /api/outside-counsel/recommendations (capability:
// outside_counsel:recommend). Ranks panel counsel by panel status,
// jurisdiction, practice-area fit, and prior spend on the matter's
// peer cases.

export type OutsideCounselRecommendation = {
  counsel_id: string;
  counsel_name: string;
  panel_status: "active" | "preferred" | "inactive";
  score: number;
  total_matters_count: number;
  active_matters_count: number;
  approved_spend_minor: number;
  // Earlier API revisions omitted the currency breakdown during rolling deployment.
  approved_spend_by_currency?: components["schemas"]["OutsideCounselRecommendationRecord"]["approved_spend_by_currency"];
  evidence: string[];
};

export type OutsideCounselRecommendationsResult = {
  matter_id: string;
  matter_title: string;
  matter_code: string;
  generated_at: string;
  results: OutsideCounselRecommendation[];
};

export async function fetchOutsideCounselRecommendations(input: {
  matterId: string;
  limit?: number;
}, options?: { signal?: AbortSignal }): Promise<OutsideCounselRecommendationsResult> {
  const data = await apiRequest<unknown>(
    "/api/outside-counsel/recommendations",
    {
      method: "POST",
      body: { matter_id: input.matterId, limit: input.limit ?? 5 },
      signal: options?.signal,
    },
  );
  return data as OutsideCounselRecommendationsResult;
}

// --- Manual hearing scheduling (BUG-004 fix, 2026-04-20) ---
// Lets a lawyer schedule a hearing from the matter page even when the
// matter has no third-party court-sync feed. Backend endpoint
// POST /api/matters/{id}/hearings has existed for a while; we just
// didn't expose it on the web. Shape mirrors
// schemas.matters.MatterHearingCreateRequest.

export type MatterHearingCreateInput = {
  matterId: string;
  hearing_on: string;  // ISO date "yyyy-mm-dd"
  forum_name: string;
  purpose: string;
  judge_name?: string | null;
  outcome_note?: string | null;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
  // Omitted means the API default (in-app and email).
  reminder_channels?: Array<"in_app" | "email" | "sms" | "whatsapp">;
};

export async function createMatterHearing(
  input: MatterHearingCreateInput,
): Promise<unknown> {
  const { matterId, ...body } = input;
  return apiRequest<unknown>(`/api/matters/${matterId}/hearings`, {
    method: "POST",
    body,
  });
}


export type MatterHearingUpdateInput = {
  matterId: string;
  hearingId: string;
  hearing_on?: string | null;
  outcome_note?: string | null;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
  create_follow_up?: boolean | null;
};

export async function updateMatterHearing(
  input: MatterHearingUpdateInput,
): Promise<unknown> {
  const { matterId, hearingId, ...body } = input;
  return apiRequest<unknown>(`/api/matters/${matterId}/hearings/${hearingId}`, {
    method: "PATCH",
    body,
  });
}

// BUG-032 (Hari 2026-05-09) — manual court-order create. The hearings
// page Orders-on-file card needs an explicit Add-order affordance;
// court-sync was the only path that produced rows before. Optional
// `orderAttachmentId` references an attachment uploaded ahead of this
// call via the existing POST /api/matters/{id}/attachments route, so
// file validation, ClamAV scan, and storage backends stay in one
// place. Workspace `court_orders` array is what the documents page
// Linked-order selector feeds from; callers should invalidate the
// `["matters", matterId, "workspace"]` query key on success.
export type MatterCourtOrderCreateInput = {
  matterId: string;
  order_date: string;
  title: string;
  summary: string;
  source?: string;
  source_reference?: string | null;
  order_text?: string | null;
  bench_name?: string | null;
  judge_names?: string[] | null;
  order_attachment_id?: string | null;
  order_kind?:
    | "daily_order"
    | "interim_order"
    | "stay_order"
    | "final_judgment"
    | "other"
    | null;
  is_interim_order?: boolean;
  stay_status?:
    | "none"
    | "granted"
    | "continued"
    | "modified"
    | "vacated"
    | "unknown"
    | null;
  stay_effective_until?: string | null;
};

export async function createMatterCourtOrder(
  input: MatterCourtOrderCreateInput,
): Promise<unknown> {
  const { matterId, ...body } = input;
  return apiRequest<unknown>(`/api/matters/${matterId}/court-orders`, {
    method: "POST",
    body,
  });
}


// --- Conflict checks (PG-001) ---
// Backend endpoints: POST /api/matters/{id}/conflict-checks (capability:
// conflicts:run), GET /api/matters/{id}/conflict-checks, PATCH
// /api/conflict-checks/{id} (capability: conflicts:resolve).
// Shape mirrors schemas.conflicts.

export type ConflictCandidate = {
  kind: "client" | "matter" | "contact";
  id: string;
  name: string;
  overlap_reason: string;
  similarity: number;
};

export type ConflictCheckRecord = {
  id: string;
  matter_id: string;
  opposing_party_name: string;
  related_party_names: string[];
  candidates: ConflictCandidate[];
  status: "pending" | "cleared" | "conflicted" | "waived";
  resolution_note: string | null;
  resolved_by_membership_id: string | null;
  resolved_at: string | null;
  ran_by_membership_id: string | null;
  matter_lifecycle_version: number;
  ran_at: string;
  created_at: string;
};

export type ConflictCheckListResponse = {
  matter_id: string;
  checks: ConflictCheckRecord[];
};

export async function runConflictCheck(input: {
  matterId: string;
  opposing_party_name: string;
  related_party_names: string[];
}): Promise<ConflictCheckRecord> {
  const { matterId, ...body } = input;
  return apiRequest<ConflictCheckRecord>(
    `/api/matters/${matterId}/conflict-checks`,
    { method: "POST", body },
  );
}

export async function listConflictChecks(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<ConflictCheckListResponse> {
  return apiRequest<ConflictCheckListResponse>(
    `/api/matters/${matterId}/conflict-checks`,
    { signal: options?.signal },
  );
}

export async function resolveConflictCheck(input: {
  checkId: string;
  status: "cleared" | "conflicted" | "waived";
  resolution_note?: string | null;
}): Promise<ConflictCheckRecord> {
  const { checkId, ...body } = input;
  return apiRequest<ConflictCheckRecord>(
    `/api/conflict-checks/${checkId}`,
    { method: "PATCH", body },
  );
}


// --- Court-sync (BG-012) ---
// Backend endpoint: POST /api/matters/{id}/court-sync/pull (capability:
// court_sync:run). Runs as a BackgroundTask; the response carries the
// enqueued job state.

export type MatterCourtSyncJob = {
  id: string;
  matter_id: string;
  status: "pending" | "running" | "completed" | "failed";
  started_at: string | null;
  finished_at: string | null;
  imported_cause_list_entries: number;
  imported_court_orders: number;
  error_message: string | null;
  created_at: string;
};

export async function pullMatterCourtSync(input: {
  matterId: string;
}): Promise<MatterCourtSyncJob> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/court-sync/pull`,
    { method: "POST", body: {} },
  );
  return data as MatterCourtSyncJob;
}

export async function generateHearingPack(input: {
  matterId: string;
  hearingId: string;
}): Promise<HearingPack> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearings/${input.hearingId}/pack`,
    { method: "POST", body: {} },
  );
  return hearingPack.parse(data);
}

export async function fetchHearingPack(input: {
  matterId: string;
  hearingId: string;
}): Promise<HearingPack | null> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearings/${input.hearingId}/pack`,
  );
  if (data === null) return null;
  return hearingPack.parse(data);
}

export async function reviewHearingPack(input: {
  matterId: string;
  packId: string;
}): Promise<HearingPack> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearing-packs/${input.packId}/review`,
    { method: "POST", body: {} },
  );
  return hearingPack.parse(data);
}

export async function completeHearing(input: {
  matterId: string;
  hearingId: string;
  outcomeNote?: string;
  createFollowUp?: boolean;
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearings/${input.hearingId}`,
    {
      method: "PATCH",
      body: {
        status: "completed",
        outcome_note: input.outcomeNote ?? null,
        create_follow_up: input.createFollowUp ?? null,
      },
    },
  );
}

export async function listDrafts(matterId: string): Promise<DraftList> {
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/drafts`);
  return draftList.parse(data);
}

export async function listDraftingData(
  matterId: string,
): Promise<DraftingDataExtractionResponse> {
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/drafting-data`);
  return draftingDataExtractionResponse.parse(data);
}

export async function extractDraftingData(
  matterId: string,
): Promise<DraftingDataExtractionResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/drafting-data/extract`,
    { method: "POST" },
  );
  return draftingDataExtractionResponse.parse(data);
}

export async function reviewDraftingDataField(input: {
  matterId: string;
  fieldId: string;
  action: "confirm" | "override" | "reject";
  overrideValue?: string | null;
}): Promise<DraftingDataField> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafting-data/${input.fieldId}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        override_value: input.overrideValue ?? null,
      },
    },
  );
  return draftingDataField.parse(data);
}

export async function fetchDraft(input: {
  matterId: string;
  draftId: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}`,
  );
  return draft.parse(data);
}

export async function createDraft(input: {
  matterId: string;
  title: string;
  draftType: DraftType;
  templateType?: string | null;
  facts?: Record<string, unknown> | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts`,
    {
      method: "POST",
      body: {
        title: input.title,
        draft_type: input.draftType,
        template_type: input.templateType ?? null,
        facts: input.facts ?? null,
      },
    },
  );
  return draft.parse(data);
}

export async function generateDraftVersion(input: {
  matterId: string;
  draftId: string;
  focusNote?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}/generate`,
    {
      method: "POST",
      body: { focus_note: input.focusNote ?? null, template_key: null },
    },
  );
  return draft.parse(data);
}

export async function saveDraftEdits(input: {
  matterId: string;
  draftId: string;
  body: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}`,
    {
      method: "PATCH",
      body: { body: input.body },
    },
  );
  return draft.parse(data);
}

type Transition = "submit" | "request-changes" | "approve" | "finalize";

async function transitionDraft(
  matterId: string,
  draftId: string,
  action: Transition,
  notes?: string,
): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/drafts/${draftId}/${action}`,
    {
      method: "POST",
      body: { notes: notes ?? null },
    },
  );
  return draft.parse(data);
}

export const submitDraft = (matterId: string, draftId: string, notes?: string) =>
  transitionDraft(matterId, draftId, "submit", notes);
export const requestDraftChanges = (
  matterId: string,
  draftId: string,
  notes?: string,
) => transitionDraft(matterId, draftId, "request-changes", notes);
export const approveDraft = (matterId: string, draftId: string, notes?: string) =>
  transitionDraft(matterId, draftId, "approve", notes);
export const finalizeDraft = (matterId: string, draftId: string, notes?: string) =>
  transitionDraft(matterId, draftId, "finalize", notes);

export function draftDocxUrl(matterId: string, draftId: string): string {
  return `${API_BASE_URL}/api/matters/${matterId}/drafts/${draftId}/export.docx`;
}

function ipPleadingBase(docketId: string, proceedingId: string): string {
  return `/api/ip/dockets/${encodeURIComponent(docketId)}/proceedings/${encodeURIComponent(proceedingId)}`;
}

export async function listIpPleadingTemplates(input: {
  docketId: string;
  proceedingId: string;
}): Promise<IpPleadingTemplateList> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/pleading-templates`,
  );
  return ipPleadingTemplateList.parse(data);
}

export async function listIpPleadingDrafts(input: {
  docketId: string;
  proceedingId: string;
}): Promise<DraftList> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts`,
  );
  return draftList.parse(data);
}

export async function getIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}`,
  );
  return draft.parse(data);
}

export async function createIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  title: string;
  templateKey: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts`,
    {
      method: "POST",
      body: {
        title: input.title,
        template_key: input.templateKey,
        facts: null,
      },
    },
  );
  return draft.parse(data);
}

export async function generateIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  focusNote?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/generate`,
    { method: "POST", body: { focus_note: input.focusNote ?? null } },
  );
  return draft.parse(data);
}

export async function saveIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  body: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}`,
    { method: "PATCH", body: { body: input.body } },
  );
  return draft.parse(data);
}

export async function transitionIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  action: Transition;
  notes?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/${input.action}`,
    { method: "POST", body: { notes: input.notes ?? null } },
  );
  return draft.parse(data);
}

export async function downloadIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
}): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/export.docx`,
  );
  return blob;
}

export async function validateIpPleadingDraft(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  versionId?: string;
}): Promise<IpDraftValidationReport> {
  const params = new URLSearchParams();
  if (input.versionId) params.set("version_id", input.versionId);
  const suffix = params.size ? `?${params.toString()}` : "";
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/validate${suffix}`,
  );
  return ipDraftValidationReport.parse(data);
}

export async function compareIpPleadingDraftRevisions(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  prevRevision: number;
  nextRevision: number;
}): Promise<DraftCompareResponse> {
  const params = new URLSearchParams({
    prev_revision: String(input.prevRevision),
    next_revision: String(input.nextRevision),
  });
  return apiRequest<DraftCompareResponse>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/compare?${params.toString()}`,
  );
}

export async function downloadIpPleadingFilingBundle(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
}): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/filing-bundle.zip`,
  );
  return blob;
}

export async function transitionIpPleadingLifecycle(input: {
  docketId: string;
  proceedingId: string;
  draftId: string;
  action: "file" | "reject-filing" | "serve";
  reference: string;
  occurredAt?: string | null;
  method?: string | null;
  notes?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `${ipPleadingBase(input.docketId, input.proceedingId)}/drafts/${encodeURIComponent(input.draftId)}/${input.action}`,
    {
      method: "POST",
      body: {
        reference: input.reference,
        occurred_at: input.occurredAt ?? null,
        method: input.method ?? null,
        notes: input.notes ?? null,
      },
    },
  );
  return draft.parse(data);
}

// PG-005 Sprint 3 (2026-05-01) — court-format-aware PDF export.
// `courtProfile` is optional; when omitted the API auto-resolves
// from the matter's `court_name`. Unknown keys fail closed server-side.
export function draftPdfUrl(
  matterId: string,
  draftId: string,
  courtProfile?: string,
): string {
  const base = `${API_BASE_URL}/api/matters/${matterId}/drafts/${draftId}/export.pdf`;
  return courtProfile
    ? `${base}?court_profile=${encodeURIComponent(courtProfile)}`
    : base;
}

// PG-005 Sprint 6 (2026-05-01) — draft revision compare. Pure-fn
// diff hunks + citation deltas between two revisions of the same
// draft.
export type DraftDiffLine = {
  kind: "equal" | "insert" | "delete" | "replace";
  prev_line_number: number | null;
  next_line_number: number | null;
  text: string;
};

export type DraftDiffHunk = {
  prev_start: number;
  prev_length: number;
  next_start: number;
  next_length: number;
  lines: DraftDiffLine[];
};

export type DraftCompareResponse = {
  draft_id: string;
  prev_revision: number;
  next_revision: number;
  prev_version_id: string;
  next_version_id: string;
  hunks: DraftDiffHunk[];
  citations_added: string[];
  citations_removed: string[];
  citations_kept: string[];
  lines_added: number;
  lines_removed: number;
  summary: string;
};

// PG-004 (2026-05-01) — Today cockpit feed.
type TodayMatterRef = {
  id: string;
  title: string;
  matter_code: string;
};

export type TodayHearing = {
  id: string;
  matter: TodayMatterRef;
  hearing_on: string; // ISO date
  forum_name: string;
  judge_name: string | null;
  purpose: string;
};

export type TodayTask = {
  id: string;
  matter: TodayMatterRef;
  title: string;
  due_on: string | null; // ISO date
  status: string;
  priority: string;
  overdue: boolean;
};

export type TodayDraftInReview = {
  id: string;
  matter: TodayMatterRef;
  title: string;
  draft_type: string;
  template_type: DraftTemplateType | null;
  updated_at_iso: string;
};

export type TodayInvoice = {
  id: string;
  matter: TodayMatterRef;
  invoice_number: string | null;
  total_amount_minor: number;
  currency: string;
  due_on: string;
  days_overdue: number;
  status: string;
};

export type TodayDeadline = {
  id: string;
  matter: TodayMatterRef;
  title: string;
  due_on: string;
  severity: string;
  days_until: number;
};

// Stream keys are stable; the metadata maps below are keyed by these.
export type TodayStreamKey =
  | "hearings_next_7d"
  | "tasks_due_or_overdue"
  | "drafts_in_review"
  | "overdue_invoices"
  | "deadlines_next_7d"
  | "ip_coverage_actions";

export type TodayIpCoverageAction = {
  coverage_id: string;
  docket_id: string;
  docket_title: string;
  deadline_title: string | null;
  due_on: string | null;
  days_until: number | null;
  critical: boolean;
  // Two different acts: deciding blocks a colleague until answered,
  // acknowledging is what stops a critical item escalating.
  kind: "decide_transfer" | "acknowledge";
  responsible_label: string;
  reason: string | null;
};

export type TodayView = {
  today: string;
  horizon_days: number;
  hearings_next_7d: TodayHearing[];
  tasks_due_or_overdue: TodayTask[];
  drafts_in_review: TodayDraftInReview[];
  overdue_invoices: TodayInvoice[];
  deadlines_next_7d: TodayDeadline[];
  // Optional so an older API (before this stream existed) still renders.
  ip_coverage_actions?: TodayIpCoverageAction[];
  // Additive bounding metadata (response-shape extension, not a
  // breaking change). Optional on the client so a new web bundle
  // talking to an older API — or vice versa — degrades gracefully:
  // absent metadata simply means "no truncation affordance".
  stream_limits?: Record<TodayStreamKey, number>;
  stream_counts?: Record<TodayStreamKey, number>;
  stream_truncated?: Record<TodayStreamKey, boolean>;
};

export async function fetchTodayView(input?: {
  horizonDays?: number;
}): Promise<TodayView> {
  const params = new URLSearchParams();
  if (input?.horizonDays) params.set("horizon_days", String(input.horizonDays));
  const qs = params.toString();
  return apiRequest<TodayView>(`/api/me/today${qs ? `?${qs}` : ""}`);
}

// PG-004 follow-up (2026-05-01) — per-matter Next-action card.
export type NextAction = {
  kind: "hearing" | "task" | "draft" | "invoice" | "deadline";
  label: string;
  detail: string;
  severity: "urgent" | "soon" | "normal";
  href: string;
  due_on_iso: string | null;
};

export async function fetchMatterNextAction(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<NextAction | null> {
  return apiRequest<NextAction | null>(
    `/api/matters/${matterId}/next-action`,
    { signal: options?.signal },
  );
}


export async function compareDraftRevisions(input: {
  matterId: string;
  draftId: string;
  prevRevision: number;
  nextRevision: number;
  contextLines?: number;
}): Promise<DraftCompareResponse> {
  const params = new URLSearchParams({
    prev_revision: String(input.prevRevision),
    next_revision: String(input.nextRevision),
  });
  if (input.contextLines !== undefined) {
    params.set("context_lines", String(input.contextLines));
  }
  return apiRequest<DraftCompareResponse>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}/compare?${params.toString()}`,
  );
}


// PG-005 Sprint 8 (2026-05-01) — pre-filing checklist.
export type FilingChecklistItem = {
  id: string;
  label: string;
  description: string;
  category: "document" | "fee" | "procedure" | "service";
  required: boolean;
  auto_satisfied: boolean;
  auto_satisfied_reason: string | null;
};

export type FilingRequiredFieldFinding = {
  key: string;
  label: string;
  description: string;
  required: boolean;
  satisfied: boolean;
  source: string | null;
};

export type FilingChecklistResponse = {
  matter_id: string;
  draft_id: string;
  template_type: DraftTemplateType;
  court_profile_key: string;
  court_display_name: string;
  items: FilingChecklistItem[];
  court_fee_note: string;
  limitation_note: string | null;
  copies_required: number;
  required_field_findings: FilingRequiredFieldFinding[];
  missing_required_field_count: number;
};

export async function fetchFilingChecklist(input: {
  matterId: string;
  draftId: string;
  courtProfile?: string;
}): Promise<FilingChecklistResponse> {
  const params = new URLSearchParams();
  if (input.courtProfile) params.set("court_profile", input.courtProfile);
  const qs = params.toString();
  const path = `/api/matters/${input.matterId}/drafts/${input.draftId}/filing-checklist${qs ? `?${qs}` : ""}`;
  return apiRequest<FilingChecklistResponse>(path);
}


// PG-005 Sprint 4 (2026-05-01) — filing-grade ZIP bundle with
// memorandum + vakalat (auto-resolved) + index + e-stamp placeholder
// + matter exhibits.
export function draftFilingBundleUrl(
  matterId: string,
  draftId: string,
  options?: {
    courtProfile?: string;
    vakalatDraftId?: string;
    attachmentIds?: string[];
  },
): string {
  const base = `${API_BASE_URL}/api/matters/${matterId}/drafts/${draftId}/filing-bundle.zip`;
  const params = new URLSearchParams();
  if (options?.courtProfile) params.set("court_profile", options.courtProfile);
  if (options?.vakalatDraftId) params.set("vakalat_draft_id", options.vakalatDraftId);
  if (options?.attachmentIds && options.attachmentIds.length > 0) {
    params.set("attachment_ids", options.attachmentIds.join(","));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export type CourtFormatProfile = {
  key: string;
  display_name: string;
  category: string;
  page_format: string;
  layout_rules: string[];
  heading_rules: string[];
  body_font_size_pt: number;
  page_number_position: string;
  page_number_format: string;
  margin_left_mm: number;
  margin_right_mm: number;
  margin_top_mm: number;
  margin_bottom_mm: number;
  cause_title_separator: string;
  cause_title_party_case: string;
  cause_title_numbered: boolean;
  required_fields: {
    key: string;
    label: string;
    description: string;
    aliases: string[];
    applies_to_templates: string[];
  }[];
};

export async function listCourtFormatProfiles(): Promise<CourtFormatProfile[]> {
  const data = await apiRequest<{ profiles: CourtFormatProfile[] }>(
    "/api/drafting/court-profiles",
  );
  return data.profiles;
}

export type MatterAttachmentProcessingStatus =
  | "pending"
  | "indexed"
  | "needs_ocr"
  | "failed";

export type MatterDocumentType =
  | "complaint_petition"
  | "notice"
  | "vakalatnama"
  | "pleading_reply"
  | "affidavit"
  | "chief_affidavit"
  | "counter_affidavit"
  | "evidence"
  | "written_submission"
  | "interim_application"
  | "order_judgment"
  | "correspondence"
  | "research"
  | "billing"
  | "other";

export type MatterLifecycleStage =
  | "initiation"
  | "pleadings"
  | "interim_applications"
  | "evidence"
  | "arguments"
  | "orders"
  | "post_order"
  | "administrative"
  | "other";

export type MatterAttachmentRecord = {
  id: string;
  matter_id: string;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
  processing_status: MatterAttachmentProcessingStatus;
  extraction_error: string | null;
  document_type: MatterDocumentType | null;
  lifecycle_stage: MatterLifecycleStage | null;
  document_date: string | null;
  notice_source: string | null;
  notice_subject: string | null;
  notice_received_on: string | null;
  notice_response: string | null;
  notice_direction: string | null;
  notice_type: string | null;
  notice_mode: string | null;
  notice_authority: string | null;
  notice_received_from: string | null;
  notice_summary: string | null;
  notice_remarks: string | null;
  notice_status: string | null;
  notice_department: string | null;
  notice_internal_spoc: string | null;
  notice_internal_remarks: string | null;
  notice_amount_minor: number | null;
  notice_dispute_amount_minor: number | null;
  notice_recovered_amount_minor: number | null;
  notice_currency: string | null;
  notice_reply_due_on: string | null;
  notice_reply_required: boolean;
  notice_reply_sent: boolean;
  notice_reply_sent_on: string | null;
  notice_reply_status: string | null;
  notice_reply_days_remaining: number | null;
  notice_sent_on: string | null;
  notice_counsel_engaged: string | null;
  notice_parent_attachment_id: string | null;
  notice_document_role: string | null;
  notice_reply_deadline_id: string | null;
  notice_reminder_offsets: number[];
  sequence_index: number | null;
  linked_court_order_id: string | null;
  hearing_id: string | null;
  created_at: string;
};

export async function uploadMatterAttachment(input: {
  matterId: string;
  file: File;
  documentType?: MatterDocumentType | null;
  lifecycleStage?: MatterLifecycleStage | null;
  documentDate?: string | null;
  noticeSource?: string | null;
  noticeSubject?: string | null;
  noticeReceivedOn?: string | null;
  noticeResponse?: string | null;
  noticeDirection?: string | null;
  noticeType?: string | null;
  noticeMode?: string | null;
  noticeAuthority?: string | null;
  noticeReceivedFrom?: string | null;
  noticeSummary?: string | null;
  noticeRemarks?: string | null;
  noticeStatus?: string | null;
  noticeDepartment?: string | null;
  noticeInternalSpoc?: string | null;
  noticeInternalRemarks?: string | null;
  noticeAmountMinor?: number | null;
  noticeDisputeAmountMinor?: number | null;
  noticeRecoveredAmountMinor?: number | null;
  noticeCurrency?: string | null;
  noticeReplyDueOn?: string | null;
  noticeReplyRequired?: boolean | null;
  noticeReplySent?: boolean | null;
  noticeReplySentOn?: string | null;
  noticeSentOn?: string | null;
  noticeCounselEngaged?: string | null;
  noticeParentAttachmentId?: string | null;
  noticeDocumentRole?: string | null;
  sequenceIndex?: number | null;
  linkedCourtOrderId?: string | null;
  hearingId?: string | null;
  /** Record a primary notice whose details match an existing one (audited). */
  allowDuplicate?: boolean;
}): Promise<MatterAttachmentRecord> {
  const body = new FormData();
  body.append("file", input.file);
  if (input.documentType) body.append("document_type", input.documentType);
  if (input.lifecycleStage) body.append("lifecycle_stage", input.lifecycleStage);
  if (input.documentDate) body.append("document_date", input.documentDate);
  if (input.noticeSource) body.append("notice_source", input.noticeSource);
  if (input.noticeSubject) body.append("notice_subject", input.noticeSubject);
  if (input.noticeReceivedOn) body.append("notice_received_on", input.noticeReceivedOn);
  if (input.noticeResponse) body.append("notice_response", input.noticeResponse);
  if (input.noticeDirection) body.append("notice_direction", input.noticeDirection);
  if (input.noticeType) body.append("notice_type", input.noticeType);
  if (input.noticeMode) body.append("notice_mode", input.noticeMode);
  if (input.noticeAuthority) body.append("notice_authority", input.noticeAuthority);
  if (input.noticeReceivedFrom) body.append("notice_received_from", input.noticeReceivedFrom);
  if (input.noticeSummary) body.append("notice_summary", input.noticeSummary);
  if (input.noticeRemarks) body.append("notice_remarks", input.noticeRemarks);
  if (input.noticeStatus) body.append("notice_status", input.noticeStatus);
  if (input.noticeDepartment) body.append("notice_department", input.noticeDepartment);
  if (input.noticeInternalSpoc) body.append("notice_internal_spoc", input.noticeInternalSpoc);
  if (input.noticeInternalRemarks) {
    body.append("notice_internal_remarks", input.noticeInternalRemarks);
  }
  if (input.noticeAmountMinor !== undefined && input.noticeAmountMinor !== null) {
    body.append("notice_amount_minor", String(input.noticeAmountMinor));
  }
  if (
    input.noticeDisputeAmountMinor !== undefined &&
    input.noticeDisputeAmountMinor !== null
  ) {
    body.append("notice_dispute_amount_minor", String(input.noticeDisputeAmountMinor));
  }
  if (
    input.noticeRecoveredAmountMinor !== undefined &&
    input.noticeRecoveredAmountMinor !== null
  ) {
    body.append("notice_recovered_amount_minor", String(input.noticeRecoveredAmountMinor));
  }
  if (input.noticeCurrency) body.append("notice_currency", input.noticeCurrency);
  if (input.noticeReplyDueOn) body.append("notice_reply_due_on", input.noticeReplyDueOn);
  if (input.noticeReplyRequired !== undefined && input.noticeReplyRequired !== null) {
    body.append("notice_reply_required", String(input.noticeReplyRequired));
  }
  if (input.noticeReplySent !== undefined && input.noticeReplySent !== null) {
    body.append("notice_reply_sent", String(input.noticeReplySent));
  }
  if (input.noticeReplySentOn) body.append("notice_reply_sent_on", input.noticeReplySentOn);
  if (input.noticeSentOn) body.append("notice_sent_on", input.noticeSentOn);
  if (input.noticeCounselEngaged) {
    body.append("notice_counsel_engaged", input.noticeCounselEngaged);
  }
  if (input.noticeParentAttachmentId) {
    body.append("notice_parent_attachment_id", input.noticeParentAttachmentId);
  }
  if (input.noticeDocumentRole) body.append("notice_document_role", input.noticeDocumentRole);
  if (input.sequenceIndex !== undefined && input.sequenceIndex !== null) {
    body.append("sequence_index", String(input.sequenceIndex));
  }
  if (input.linkedCourtOrderId) {
    body.append("linked_court_order_id", input.linkedCourtOrderId);
  }
  if (input.hearingId) {
    body.append("hearing_id", input.hearingId);
  }
  if (input.allowDuplicate) body.append("allow_duplicate", "true");
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/attachments`,
    { method: "POST", body },
  );
  return data as MatterAttachmentRecord;
}

export async function updateMatterAttachmentMetadata(input: {
  matterId: string;
  attachmentId: string;
  document_type?: MatterDocumentType | null;
  lifecycle_stage?: MatterLifecycleStage | null;
  document_date?: string | null;
  notice_source?: string | null;
  notice_subject?: string | null;
  notice_received_on?: string | null;
  notice_response?: string | null;
  notice_direction?: string | null;
  notice_type?: string | null;
  notice_mode?: string | null;
  notice_authority?: string | null;
  notice_received_from?: string | null;
  notice_summary?: string | null;
  notice_remarks?: string | null;
  notice_status?: string | null;
  notice_department?: string | null;
  notice_internal_spoc?: string | null;
  notice_internal_remarks?: string | null;
  notice_amount_minor?: number | null;
  notice_dispute_amount_minor?: number | null;
  notice_recovered_amount_minor?: number | null;
  notice_currency?: string | null;
  notice_reply_due_on?: string | null;
  notice_reply_required?: boolean | null;
  notice_reply_sent?: boolean | null;
  notice_reply_sent_on?: string | null;
  notice_sent_on?: string | null;
  notice_counsel_engaged?: string | null;
  notice_parent_attachment_id?: string | null;
  notice_document_role?: string | null;
  notice_reminder_offsets?: number[] | null;
  sequence_index?: number | null;
  linked_court_order_id?: string | null;
  hearing_id?: string | null;
}): Promise<MatterAttachmentRecord> {
  const { matterId, attachmentId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/attachments/${attachmentId}/metadata`,
    { method: "PATCH", body },
  );
  return data as MatterAttachmentRecord;
}

/** One record linked to a matter document, from the deletion preview. */
export type MatterDocumentDependency = {
  kind: string;
  /** True when it prevents deletion until resolved. */
  blocking: boolean;
  label: string;
  /** How to resolve a blocker, or what deleting does to the record. */
  detail: string;
  record_id?: string | null;
  count: number;
  href?: string | null;
};

export type MatterDocumentDeletionPreview = {
  matter_id: string;
  attachment_id: string;
  filename: string;
  already_deleted: boolean;
  deletable: boolean;
  blocking: MatterDocumentDependency[];
  informational: MatterDocumentDependency[];
  /** Echoed on delete; a changed set of dependencies is refused (409). */
  dependency_fingerprint: string;
  retention_note: string;
};

export type MatterDocumentDeletionResult = {
  matter_id: string;
  attachment_id: string;
  filename: string;
  deleted_at: string;
  deleted_by_membership_id: string | null;
  reason: string;
  already_deleted: boolean;
  retention_note: string;
};

export async function fetchMatterDocumentDeletionPreview(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterDocumentDeletionPreview> {
  return apiRequest<MatterDocumentDeletionPreview>(
    `/api/matters/${encodeURIComponent(input.matterId)}/attachments/${encodeURIComponent(
      input.attachmentId,
    )}/deletion-preview`,
  );
}

/** Delete a matter document: it is hidden everywhere and retained, never destroyed. */
export async function deleteMatterDocument(input: {
  matterId: string;
  attachmentId: string;
  reason: string;
  expectedDependencyFingerprint: string;
}): Promise<MatterDocumentDeletionResult> {
  return apiRequest<MatterDocumentDeletionResult>(
    `/api/matters/${encodeURIComponent(input.matterId)}/attachments/${encodeURIComponent(
      input.attachmentId,
    )}`,
    {
      method: "DELETE",
      body: {
        reason: input.reason,
        expected_dependency_fingerprint: input.expectedDependencyFingerprint,
      },
    },
  );
}

export async function retryMatterAttachment(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterAttachmentRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/retry`,
    { method: "POST", body: {} },
  );
  return data as MatterAttachmentRecord;
}

export async function reindexMatterAttachment(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterAttachmentRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/reindex`,
    { method: "POST", body: {} },
  );
  return data as MatterAttachmentRecord;
}

// Sprint Q11 — attachment download URL helper for the inline PDF
// viewer. The API streams the bytes directly, so we construct the
// absolute URL (including the API host) and let the browser fetch it
// with the cookie/bearer attached. Returning a Blob would force us
// to keep the PDF in JS memory; streaming through <object>/<iframe>
// is what react-pdf prefers.
export function matterAttachmentDownloadUrl(input: {
  matterId: string;
  attachmentId: string;
  inline?: boolean;
}): string {
  const base = `${API_BASE_URL}/api/matters/${input.matterId}/attachments/${input.attachmentId}/download`;
  return input.inline ? `${base}?inline=true` : base;
}

export async function fetchMatterAttachmentBlob(input: {
  matterId: string;
  attachmentId: string;
  inline?: boolean;
  signal?: AbortSignal;
}): Promise<Blob> {
  const path = `/api/matters/${input.matterId}/attachments/${input.attachmentId}/download${input.inline ? "?inline=true" : ""}`;
  const { blob } = await apiDownloadRequest(path, { signal: input.signal });
  return blob;
}

// OCR & Translate: versions of a matter document produced by OCR and
// machine translation. Every call goes to CaseOps; the browser never
// talks to an OCR or translation provider.
export type RenditionLanguage = components["schemas"]["RenditionCreateRequest"]["source_language"];
export type RenditionSummary = components["schemas"]["RenditionSummary"];
export type RenditionDetail = components["schemas"]["RenditionDetail"];
export type RenditionPage = components["schemas"]["RenditionPage"];
export type RenditionParagraph = components["schemas"]["RenditionParagraph"];
export type RenditionProviderReadiness = components["schemas"]["ProviderReadiness"];
export type RenditionMutationResponse = components["schemas"]["RenditionMutationResponse"];
export type AttachmentRenditionsResponse = components["schemas"]["AttachmentRenditionsResponse"];
export type MatterRenditionsResponse = components["schemas"]["MatterRenditionsResponse"];
export type RenditionReviewStatusInput =
  components["schemas"]["RenditionReviewRequest"]["review_status"];

function renditionsPath(matterId: string, attachmentId: string): string {
  return `/api/matters/${encodeURIComponent(matterId)}/attachments/${encodeURIComponent(
    attachmentId,
  )}/renditions`;
}

function renditionPath(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): string {
  return `${renditionsPath(input.matterId, input.attachmentId)}/${encodeURIComponent(
    input.renditionId,
  )}`;
}

export async function listMatterDocumentRenditions(
  matterId: string,
): Promise<MatterRenditionsResponse> {
  return apiRequest<MatterRenditionsResponse>(
    `/api/matters/${encodeURIComponent(matterId)}/document-renditions`,
  );
}

export async function listAttachmentRenditions(input: {
  matterId: string;
  attachmentId: string;
}): Promise<AttachmentRenditionsResponse> {
  return apiRequest<AttachmentRenditionsResponse>(
    renditionsPath(input.matterId, input.attachmentId),
  );
}

export async function createAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  sourceLanguage: RenditionLanguage;
  targetLanguage: RenditionLanguage | null;
}): Promise<RenditionMutationResponse> {
  const body: components["schemas"]["RenditionCreateRequest"] = {
    source_language: input.sourceLanguage,
    target_language: input.targetLanguage,
  };
  return apiRequest<RenditionMutationResponse>(
    renditionsPath(input.matterId, input.attachmentId),
    { method: "POST", body },
  );
}

export async function createRenditionTranslation(input: {
  matterId: string;
  attachmentId: string;
  ocrRenditionId: string;
  targetLanguage: RenditionLanguage;
}): Promise<RenditionMutationResponse> {
  const body: components["schemas"]["TranslationCreateRequest"] = {
    target_language: input.targetLanguage,
  };
  return apiRequest<RenditionMutationResponse>(
    `${renditionPath({ ...input, renditionId: input.ocrRenditionId })}/translations`,
    { method: "POST", body },
  );
}

export async function retryAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): Promise<RenditionMutationResponse> {
  return apiRequest<RenditionMutationResponse>(`${renditionPath(input)}/retry`, {
    method: "POST",
  });
}

export async function reviewAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
  reviewStatus: RenditionReviewStatusInput;
  note: string | null;
}): Promise<RenditionSummary> {
  const body: components["schemas"]["RenditionReviewRequest"] = {
    review_status: input.reviewStatus,
    note: input.note,
  };
  return apiRequest<RenditionSummary>(`${renditionPath(input)}/review`, {
    method: "POST",
    body,
  });
}

export async function fetchAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): Promise<RenditionDetail> {
  return apiRequest<RenditionDetail>(renditionPath(input));
}

export function attachmentRenditionDownloadUrl(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): string {
  return `${API_BASE_URL}${renditionPath(input)}/download`;
}

/** Download the translated PDF through the authenticated CaseOps API. */
export async function downloadAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
  fallbackName: string;
}): Promise<void> {
  const { blob, headers } = await apiDownloadRequest(`${renditionPath(input)}/download`);
  saveDownloadedBlob(blob, headers, input.fallbackName);
}

export type MatterAttachmentPreview = {
  attachment_id: string;
  filename: string;
  content_type: string;
  paragraphs: string[];
  table_rows: string[][];
};

export async function fetchMatterAttachmentPreview(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterAttachmentPreview> {
  return apiRequest<MatterAttachmentPreview>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/preview`,
  );
}

export function matterAttachmentBulkDownloadUrl(input: {
  matterId: string;
  attachmentIds: string[];
}): string {
  const params = new URLSearchParams();
  for (const attachmentId of input.attachmentIds) {
    params.append("attachment_ids", attachmentId);
  }
  return `${API_BASE_URL}/api/matters/${input.matterId}/attachments/bulk-download?${params.toString()}`;
}

// Sprint Q10 — matter attachment annotations CRUD.
export interface MatterAttachmentAnnotationRecord {
  id: string;
  matter_attachment_id: string;
  kind: "highlight" | "note" | "flag";
  page: number;
  bbox?: number[] | null;
  quoted_text?: string | null;
  body?: string | null;
  color?: string | null;
}

export async function listMatterAttachmentAnnotations(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterAttachmentAnnotationRecord[]> {
  const data = await apiRequest<{ annotations: MatterAttachmentAnnotationRecord[] }>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/annotations`,
  );
  return data.annotations;
}

export async function createMatterAttachmentAnnotation(input: {
  matterId: string;
  attachmentId: string;
  kind?: "highlight" | "note" | "flag";
  page: number;
  bbox?: number[];
  quotedText?: string;
  body?: string;
  color?: string;
}): Promise<MatterAttachmentAnnotationRecord> {
  const data = await apiRequest<MatterAttachmentAnnotationRecord>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/annotations`,
    {
      method: "POST",
      body: {
        kind: input.kind ?? "highlight",
        page: input.page,
        bbox: input.bbox,
        quoted_text: input.quotedText,
        body: input.body,
        color: input.color,
      },
    },
  );
  return data;
}

export async function deleteMatterAttachmentAnnotation(input: {
  matterId: string;
  attachmentId: string;
  annotationId: string;
}): Promise<void> {
  await apiRequest<void>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/annotations/${input.annotationId}`,
    { method: "DELETE" },
  );
}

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

// --------------------------------------------------------------
// Admin notifications (BUG-013 dashboard)
// --------------------------------------------------------------

export type HearingReminderStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "failed"
  | "cancelled";

export type HearingReminderRecord = {
  id: string;
  company_id: string;
  matter_id: string;
  hearing_id: string;
  recipient_email: string | null;
  channel: string;
  scheduled_for: string;
  status: HearingReminderStatus;
  provider: string | null;
  provider_message_id: string | null;
  last_error: string | null;
  attempts: number;
  sent_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
  intent_ids: string[];
  delivery_status: string | null;
  destination_version: number | null;
  superseded_by_intent_id: string | null;
  fallback_sent: boolean;
};

export type NotificationDeliveryIntentRecord = {
  id: string;
  channel: string;
  status: string;
  event_type: string;
  source_type: string;
  source_id: string;
  scheduled_for: string | null;
  attempts: number;
  destination_version: number;
  destination: string | null;
  critical: boolean;
  suppression_reason: string | null;
  fallback_intent_id: string | null;
  superseded_by_intent_id: string | null;
  recovery_of_intent_id: string | null;
  last_error_redacted: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailSuppressionRecord = {
  id: string;
  provider: string;
  category: string;
  affected_address: string;
  first_occurrence: string;
  last_occurrence: string;
  recovery_action: string | null;
  recovered_at: string | null;
  fallback_sent: boolean;
};

export type NotificationMetrics = {
  due: number;
  attempted: number;
  delivered: number;
  suppressed: number;
  bounced: number;
  failed: number;
  fallback: number;
  stale_queue: number;
  critical_alerts: number;
};

export type HearingReminderListResponse = {
  reminders: HearingReminderRecord[];
  total_queued: number;
  total_sent: number;
  total_delivered: number;
  total_failed: number;
  intents: NotificationDeliveryIntentRecord[];
  suppressions: EmailSuppressionRecord[];
  metrics: NotificationMetrics | null;
};

export async function listAdminNotifications(input?: {
  status?: "all" | HearingReminderStatus;
  limit?: number;
}): Promise<HearingReminderListResponse> {
  const qs = new URLSearchParams();
  if (input?.status && input.status !== "all") qs.set("status_filter", input.status);
  if (input?.limit) qs.set("limit", String(input.limit));
  const path = qs.toString()
    ? `/api/admin/notifications?${qs.toString()}`
    : "/api/admin/notifications";
  return apiRequest<HearingReminderListResponse>(path);
}

export async function testCurrentUserNotification(): Promise<{
  intent: NotificationDeliveryIntentRecord;
  message: string;
}> {
  return apiRequest("/api/notification-preferences/test", { method: "POST", body: {} });
}

export async function previewNotificationRecovery(intentId: string): Promise<{
  original_intent_id: string;
  recoverable: boolean;
  requires_changed_destination: boolean;
  next_destination_version: number;
  current_status: string;
  impact: string;
}> {
  return apiRequest(`/api/admin/notifications/intents/${intentId}/recovery-preview`);
}

export async function recoverNotificationIntent(input: {
  intentId: string;
  recoveryAction: string;
  replacementMembershipId?: string | null;
}): Promise<{ intent: NotificationDeliveryIntentRecord; message: string }> {
  return apiRequest(`/api/admin/notifications/intents/${input.intentId}/recover`, {
    method: "POST",
    body: {
      recovery_action: input.recoveryAction,
      replacement_membership_id: input.replacementMembershipId || null,
    },
  });
}

export async function recoverEmailSuppression(input: {
  suppressionId: string;
  recoveryAction: string;
  replacementMembershipId?: string | null;
}): Promise<EmailSuppressionRecord> {
  return apiRequest(`/api/admin/notifications/suppressions/${input.suppressionId}/recover`, {
    method: "POST",
    body: {
      recovery_action: input.recoveryAction,
      replacement_membership_id: input.replacementMembershipId || null,
    },
  });
}


export type PaymentConfig = { pine_labs_configured: boolean };

/**
 * Fetch the environment-level payment-gateway readiness so the UI
 * can gate the Pay Link button before the user clicks it (BUG-015).
 * Cached at the React-Query layer for 5 minutes; every tenant in an
 * environment sees the same answer.
 */
export async function fetchPaymentConfig(): Promise<PaymentConfig> {
  return apiRequest<PaymentConfig>("/api/payments/config");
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

// --- Sprint 9 BG-024: court intelligence ---

export type CourtRecord = {
  id: string;
  name: string;
  short_name: string;
  forum_level: string;
  jurisdiction: string | null;
  seat_city: string | null;
  hc_catalog_key: string | null;
  is_active: boolean;
  created_at: string;
};

export type JudgeRecord = {
  id: string;
  court_id: string;
  full_name: string;
  honorific: string | null;
  current_position: string | null;
  is_active: boolean;
  mapped_authority_count?: number;
  analytics_eligible_authority_count?: number;
};

export type CourtAuthorityStub = {
  id: string;
  title: string;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
};

export type CourtAnalyticsCount = {
  label: string;
  count: number;
};

export type CourtPracticeAreaTrendPoint = {
  year: number;
  area: string;
  count: number;
};

export type CourtAnalyticsCase = {
  id: string;
  title: string;
  court_name: string;
  bench_name: string | null;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  source: string;
  source_reference: string | null;
  source_action: import("@/components/app/SourceAction").SourceActionContract;
  practice_area: string;
  statutes_or_sections: string[];
  summary_preview: string | null;
};

export type CourtDescriptiveAnalytics = {
  disclaimer: string;
  sample_size: number;
  analyzed_document_count: number;
  sample_size_threshold: number;
  sample_size_label: string;
  pattern_claims_suppressed: boolean;
  limitations: string[];
  case_list: CourtAnalyticsCase[];
  practice_area_counts: CourtAnalyticsCount[];
  statute_counts: CourtAnalyticsCount[];
  court_counts: CourtAnalyticsCount[];
  practice_area_trends: CourtPracticeAreaTrendPoint[];
};

export type CourtProfile = {
  court: CourtRecord;
  judges: JudgeRecord[];
  portfolio_matter_count: number;
  authority_document_count: number;
  recent_authorities: CourtAuthorityStub[];
  analytics?: CourtDescriptiveAnalytics | null;
};

export async function listCourts(params?: {
  forumLevel?: string;
}): Promise<{ courts: CourtRecord[] }> {
  const qs = new URLSearchParams();
  if (params?.forumLevel) qs.set("forum_level", params.forumLevel);
  const path = qs.toString() ? `/api/courts/?${qs.toString()}` : "/api/courts/";
  return apiRequest(path);
}

export async function fetchCourtProfile(courtId: string): Promise<CourtProfile> {
  return apiRequest(`/api/courts/${courtId}`);
}

// Aishwarya 2026-12-03 row 5 - the in-app judgment viewer.
export type AuthorityDocumentPage = {
  /** The page number the judgment prints ("Page N of M"); null when pages are unknown. */
  page_number: number | null;
  text: string;
};

export type AuthorityDocumentView = {
  id: string;
  title: string;
  court_name: string;
  forum_level: string;
  document_type: string;
  bench_name: string | null;
  judges: string[];
  decision_date: string | null;
  case_reference: string | null;
  case_number: string | null;
  neutral_citation: string | null;
  sections_cited: string[];
  summary: string | null;
  source: string;
  source_label: string;
  /** Display text only; never a link. */
  source_file_name: string | null;
  original_file_retained: boolean;
  provenance_note: string;
  source_action: import("@/components/app/SourceAction").SourceActionContract;
  legal_review_status: string;
  text_state: "available" | "withheld" | "not_extracted";
  text_withheld_reason: string | null;
  page_boundaries: "source_page_markers" | "not_preserved";
  stated_page_count: number | null;
  pages: AuthorityDocumentPage[];
  text_char_count: number;
  text_truncated: boolean;
  ingested_at: string;
  retrieved_at: string | null;
};

export async function fetchAuthorityDocumentView(
  authorityId: string,
): Promise<AuthorityDocumentView> {
  return apiRequest(`/api/authorities/documents/${encodeURIComponent(authorityId)}`);
}

export type JudgePracticeAreaCount = {
  area: string;
  count: number;
};

export type JudgeDecisionVolumePoint = {
  year: number;
  count: number;
};

export type JudgeAppointmentRecord = {
  id: string;
  court_id: string;
  court_name: string;
  role: string;
  start_date: string | null;
  end_date: string | null;
  source_url: string | null;
  source_evidence_text: string | null;
  source_action: import("@/components/app/SourceAction").SourceActionContract;
};

export type JudgeProfileAliasRecord = {
  id: string;
  alias_text: string;
  source: string;
  source_url: string | null;
  source_action: import("@/components/app/SourceAction").SourceActionContract;
};

export type JudgeMappedAuthority = CourtAuthorityStub & {
  court_name: string;
  bench_name: string | null;
  source: string;
  source_reference: string | null;
  source_action: import("@/components/app/SourceAction").SourceActionContract;
  mapping_confidence: string;
  mapping_status: string;
  mapping_evidence: Record<string, unknown> | null;
  raw_judge_name: string | null;
  role: string;
  analytics_eligible: boolean;
};

export type JudgeCoverageState =
  | "mapped_results"
  | "no_filter_matches"
  | "no_judgments_for_judge"
  | "no_mapped_corpus";

export type JudgeAuthoritiesResponse = {
  judge_id: string;
  authorities: JudgeMappedAuthority[];
  returned_count: number;
  has_more: boolean;
  next_cursor: string | null;
  mapped_authority_count: number;
  analytics_eligible_authority_count: number;
  coverage_state: JudgeCoverageState;
  coverage_disclaimer: string;
};

export type JudgeProfile = {
  judge: JudgeRecord;
  court: CourtRecord;
  identity_source_action: import("@/components/app/SourceAction").SourceActionContract;
  aliases: JudgeProfileAliasRecord[];
  portfolio_matter_count: number;
  authority_document_count: number;
  analytics_eligible_authority_count: number;
  mapping_coverage_percent: number;
  coverage_state: JudgeCoverageState;
  coverage_disclaimer: string;
  recent_authorities: JudgeMappedAuthority[];
  recent_authorities_has_more: boolean;
  recent_authorities_next_cursor: string | null;
  analytics?: CourtDescriptiveAnalytics | null;
  // P1 (Sprint P, 2026-04-25). Backend ships these today; the web
  // page just needs to render them. Optional with default fallback so
  // older cached responses don't break the type checker.
  practice_areas?: JudgePracticeAreaCount[];
  decision_volume?: JudgeDecisionVolumePoint[];
  earliest_decision_date?: string | null;
  latest_decision_date?: string | null;
  structured_match_coverage_percent?: number;
  // Slice A (MOD-TS-001-B, 2026-04-25). Career timeline; oldest first.
  // Empty array when no career has been backfilled yet (e.g. an HC
  // judge before the per-HC scraper runs).
  career?: JudgeAppointmentRecord[];
};

export async function fetchJudgeProfile(judgeId: string): Promise<JudgeProfile> {
  return apiRequest(`/api/courts/judges/${judgeId}`);
}

export async function fetchJudgeAuthorities(
  judgeId: string,
  params: {
    cursor?: string | null;
    limit?: number;
    yearFrom?: number;
    yearTo?: number;
    mappingConfidence?: string;
  } = {},
): Promise<JudgeAuthoritiesResponse> {
  const query = new URLSearchParams();
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.yearFrom) query.set("year_from", String(params.yearFrom));
  if (params.yearTo) query.set("year_to", String(params.yearTo));
  if (params.mappingConfidence) {
    query.set("mapping_confidence", params.mappingConfidence);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest(`/api/courts/judges/${judgeId}/authorities${suffix}`);
}

// MOD-TS-017 Slice S2 (2026-04-25) — bare-acts browser API.
export type StatuteRecord = {
  id: string;
  short_name: string;
  long_name: string;
  enacted_year: number | null;
  jurisdiction: string;
  source_url: string | null;
  issuing_body?: string | null;
  source_category?: string;
  source_status?: string;
  legal_status?: string;
  verification_status?: string;
  publication_date?: string | null;
  effective_from?: string | null;
  effective_to?: string | null;
  source_retrieved_at?: string | null;
  source_sha256?: string | null;
  exact_source_version?: string | null;
  history_status?: string;
  is_active?: boolean;
};

export type StatuteListItem = {
  id: string;
  short_name: string;
  long_name: string;
  enacted_year: number | null;
  jurisdiction: string;
  source_url: string | null;
  // "repealed" marks a retained historical edition, never current law.
  legal_status: string;
  section_count: number;
  catalog_section_count?: number;
  coverage_label?: string;
};

export type StatuteListResponse = {
  statutes: StatuteListItem[];
  total_section_count: number;
  total_catalog_section_count?: number;
  coverage_label?: string;
};

export type StatuteTable = {
  title: string;
  columns: string[];
  rows: {
    serial: string;
    cells: string[];
    sha256: string;
    fragments: { page: number; bbox: [number, number, number, number]; cells: string[] }[];
  }[];
  physical_row_count: number;
};

export type StatuteSectionRecord = {
  id: string;
  statute_id: string;
  section_number: string;
  section_label: string | null;
  section_text: string | null;
  structured_tables?: StatuteTable[];
  section_text_source: string | null;
  editorial_notes?: string | null;
  case_annotations?: string | null;
  ai_explanation?: string | null;
  is_provisional: boolean;
  section_url: string | null;
  parent_section_id: string | null;
  ordinal: number;
  verification_status:
    | "unverified"
    | "verified_official"
    | "verified_licensed"
    | "quarantined"
    | "retired";
  source_sha256: string | null;
  source_publisher: string | null;
  issuing_body?: string | null;
  source_category?: string;
  source_status?: string;
  legal_status?: string;
  publication_date?: string | null;
  effective_from?: string | null;
  effective_to?: string | null;
  amendment_metadata_json?: Record<string, unknown>;
  history_status?: string;
  exact_source_version?: string | null;
  source_locator_type?: string;
  link_health_status?: string;
  link_last_checked_at?: string | null;
  link_last_error?: string | null;
  source_retrieved_at: string | null;
  source_version: number;
  verified_at: string | null;
  quarantine_reason: string | null;
  source_action: import("@/components/app/SourceAction").SourceActionContract;
};

// Lightweight section row for the LIST endpoint — drops `section_text`
// for payload size (IPC with 511 sections × ~500 chars/section was a
// 250KB+ JSON that took 30-90s on a cold cache). Callers needing the
// full text fetch the section-detail endpoint.
export type StatuteSectionListItem = Omit<StatuteSectionRecord, "section_text" | "structured_tables">;

export type StatuteSectionCatalogListItem = {
  id: string;
  statute_id: string;
  legal_status?: string;
  section_number: string;
  section_label: string | null;
  ordinal: number;
  selection_state:
    | "verified_selectable"
    | "verification_pending"
    | "quarantined"
    | "retired";
};

export type StatuteSectionsListResponse = {
  statute: StatuteRecord;
  sections: StatuteSectionListItem[];
  catalog_sections: StatuteSectionCatalogListItem[];
  verified_section_count: number;
  catalog_section_count: number;
  coverage_label: string;
};

export type StatuteSectionDetailResponse = {
  statute: StatuteRecord;
  section: StatuteSectionRecord;
  parent_section: StatuteSectionRecord | null;
  child_sections: StatuteSectionRecord[];
};

export async function listStatutes(): Promise<StatuteListResponse> {
  return apiRequest("/api/statutes/");
}

export async function fetchStatute(statuteId: string): Promise<StatuteRecord> {
  return apiRequest(`/api/statutes/${statuteId}`);
}

export async function listStatuteSections(
  statuteId: string,
): Promise<StatuteSectionsListResponse> {
  return apiRequest(`/api/statutes/${statuteId}/sections`);
}

export async function fetchStatuteSection(
  statuteId: string,
  sectionNumber: string,
): Promise<StatuteSectionDetailResponse> {
  return apiRequest(
    `/api/statutes/${statuteId}/sections/${encodeURIComponent(sectionNumber)}`,
  );
}

export type StatuteSourceVersionRecord = {
  id: string;
  section_id: string;
  proposed_source_version: number;
  candidate_text: string;
  candidate_sha256: string;
  source_url: string;
  source_publisher: string;
  issuing_body: string;
  source_category: string;
  source_status: "official" | "licensed";
  legal_status: string;
  source_locator_type: string;
  exact_source_version: string;
  retrieved_at: string;
  publication_date: string | null;
  effective_from: string | null;
  effective_to: string | null;
  amendment_metadata_json: Record<string, unknown>;
  diff_unified: string;
  status: "pending" | "approved" | "rejected" | "superseded";
  proposed_by_membership_id: string;
  proposed_at: string;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
};

export async function listStatuteSourceVersions(
  sectionId: string,
): Promise<{ versions: StatuteSourceVersionRecord[] }> {
  return apiRequest(
    `/api/statutes/verification/sections/${encodeURIComponent(sectionId)}/source-versions`,
  );
}

export async function proposeStatuteSourceVersion(input: {
  sectionId: string;
  expected_source_version: number;
  candidate_text: string;
  source_url: string;
  source_publisher: string;
  issuing_body: string;
  source_status: "official" | "licensed";
  exact_source_version: string;
  retrieved_at: string;
  effective_from?: string | null;
}): Promise<StatuteSourceVersionRecord> {
  const { sectionId, ...body } = input;
  return apiRequest(
    `/api/statutes/verification/sections/${encodeURIComponent(sectionId)}/source-versions`,
    {
      method: "POST",
      body: {
        ...body,
        source_category: "consolidated_statute",
        legal_status: "enacted",
        source_locator_type: "section_deep_link",
        source_policy: {},
        amendment_metadata: {},
      },
    },
  );
}

export async function decideStatuteSourceVersion(input: {
  proposalId: string;
  expected_source_version: number;
  decision: "approve" | "reject";
  reason: string;
}): Promise<StatuteSourceVersionRecord> {
  const { proposalId, ...body } = input;
  return apiRequest(
    `/api/statutes/verification/source-versions/${encodeURIComponent(proposalId)}/decision`,
    { method: "POST", body },
  );
}

// Slice S4 (MOD-TS-017, 2026-04-25) — matter statute references.
export type LegalUpdateType =
  | "act"
  | "amendment"
  | "ordinance"
  | "notification"
  | "repeal"
  | "regulation"
  | "circular"
  | "order"
  | "practice_direction";

export type LegalUpdateSummaryRecord = {
  plain_english_summary: string;
  affected_acts: string[];
  affected_sections: string[];
  change_kind: string;
  practical_legal_impact: string;
  suggested_lawyer_review_actions: string[];
  confidence: "low" | "medium" | "high";
  source_url: string;
  provenance_status: string;
  review_framing: string;
};

export type LegalUpdateWatchlistRecord = {
  id: string;
  company_id: string;
  name: string;
  practice_area: string | null;
  statute_id: string | null;
  jurisdiction: string | null;
  statute_terms: string[];
  source_key: string | null;
  source_category: string | null;
  update_types: LegalUpdateType[];
  since_date: string | null;
  until_date: string | null;
  matter_id: string | null;
  contract_id: string | null;
  is_archived: boolean;
  created_by_membership_id: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type LegalUpdateWatchlistListResponse = {
  watchlists: LegalUpdateWatchlistRecord[];
};

export type LegalUpdateRecord = {
  id: string;
  company_id: string;
  watchlist_id: string;
  source_record_id: string | null;
  update_type: LegalUpdateType;
  title: string;
  statute_id: string | null;
  statute_section_id: string | null;
  authority_document_id: string | null;
  matter_id: string | null;
  contract_id: string | null;
  statute_name: string | null;
  section_number: string | null;
  jurisdiction: string | null;
  source_key: string;
  source_category: string;
  source_url: string | null;
  provenance_status: string;
  relevance_explanation: string;
  effective_date: string | null;
  published_date: string | null;
  decision_date: string | null;
  snippet: string | null;
  summary: LegalUpdateSummaryRecord | null;
  is_read: boolean;
  read_at: string | null;
  dismissed_at: string | null;
  created_at: string;
};

export type LegalUpdateListResponse = {
  updates: LegalUpdateRecord[];
};

export type LegalUpdateRunResponse = {
  watchlist_id: string;
  preview_only: boolean;
  matched_count: number;
  created_count: number;
  matches: LegalUpdateRecord[];
  delivery_status: "in_app_only";
};

export type LegalUpdateDigestPreviewResponse = {
  generated_at: string;
  unread_count: number;
  dismissed_count: number;
  updates: LegalUpdateRecord[];
  delivery_status: "in_app_only";
  delivery_note: string;
};

export type LegalUpdateSourceRunRecord = {
  id: string;
  source_key: string;
  status: "completed" | "failed" | "partial";
  started_at: string;
  completed_at: string | null;
  fetched_count: number;
  created_count: number;
  changed_count: number;
  error_message: string | null;
  metadata: Record<string, unknown>;
};

export type LegalUpdateSourceRecord = {
  id: string;
  source_key: string;
  source_record_key: string;
  update_type: LegalUpdateType;
  title: string;
  normalized_title: string;
  source_url: string;
  source_document_url: string | null;
  published_date: string | null;
  effective_date: string | null;
  act_year: number | null;
  statute_id: string | null;
  statute_section_ids: string[];
  sections_changed: string[];
  source_category: string | null;
  provenance_status: string;
  content_hash: string;
  summary: LegalUpdateSummaryRecord | null;
  summary_status: "pending" | "completed" | "failed" | "not_required";
  first_seen_at: string;
  last_seen_at: string;
  updated_at: string;
};

export type LegalUpdateSourceRecordListResponse = {
  records: LegalUpdateSourceRecord[];
};

export type StatuteChangeEventRecord = {
  id: string;
  statute_id: string;
  source_record_id: string;
  change_type: "new_act" | "amendment" | "repeal" | "notification" | "unknown";
  title: string;
  sections_changed: string[];
  summary: string | null;
  comparison: Record<string, unknown>;
  published_date: string | null;
  effective_date: string | null;
  source_url: string;
  created_at: string;
};

export type StatuteAmendmentHistoryResponse = {
  statute_id: string;
  events: StatuteChangeEventRecord[];
};

export type LegalUpdateWatchlistInput = {
  name: string;
  practice_area?: string | null;
  statute_id?: string | null;
  jurisdiction?: string | null;
  statute_terms?: string[];
  source_key?: string | null;
  source_category?: string | null;
  update_types?: LegalUpdateType[];
  since_date?: string | null;
  until_date?: string | null;
  matter_id?: string | null;
  contract_id?: string | null;
};

export async function listLegalUpdateWatchlists(): Promise<LegalUpdateWatchlistListResponse> {
  return apiRequest("/api/statutes/legal-updates/watchlists");
}

export async function createLegalUpdateWatchlist(
  input: LegalUpdateWatchlistInput,
): Promise<LegalUpdateWatchlistRecord> {
  return apiRequest("/api/statutes/legal-updates/watchlists", {
    method: "POST",
    body: input,
  });
}

export async function updateLegalUpdateWatchlist(
  watchlistId: string,
  input: Partial<LegalUpdateWatchlistInput> & { is_archived?: boolean },
): Promise<LegalUpdateWatchlistRecord> {
  return apiRequest(
    `/api/statutes/legal-updates/watchlists/${encodeURIComponent(watchlistId)}`,
    { method: "PATCH", body: input },
  );
}

export async function runLegalUpdateWatchlist(input: {
  watchlistId: string;
  previewOnly?: boolean;
  limit?: number;
}): Promise<LegalUpdateRunResponse> {
  return apiRequest(
    `/api/statutes/legal-updates/watchlists/${encodeURIComponent(input.watchlistId)}/run`,
    {
      method: "POST",
      body: {
        preview_only: input.previewOnly ?? false,
        limit: input.limit ?? 20,
      },
    },
  );
}

export async function listLegalUpdates(input?: {
  includeDismissed?: boolean;
  limit?: number;
}): Promise<LegalUpdateListResponse> {
  const qs = new URLSearchParams();
  if (input?.includeDismissed) qs.set("include_dismissed", "true");
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiRequest(
    `/api/statutes/legal-updates${qs.toString() ? `?${qs.toString()}` : ""}`,
  );
}

export async function updateLegalUpdate(
  updateId: string,
  action: "read" | "dismiss",
): Promise<LegalUpdateRecord> {
  return apiRequest(`/api/statutes/legal-updates/${encodeURIComponent(updateId)}`, {
    method: "PATCH",
    body: { action },
  });
}

export async function fetchLegalUpdateDigestPreview(
  limit = 10,
): Promise<LegalUpdateDigestPreviewResponse> {
  return apiRequest(`/api/statutes/legal-updates/digest-preview?limit=${limit}`);
}

export async function listLegalUpdateSourceRecords(input?: {
  sourceKey?: string;
  updateType?: LegalUpdateType;
  statuteId?: string;
  summaryStatus?: LegalUpdateSourceRecord["summary_status"];
  sinceDate?: string;
  untilDate?: string;
  limit?: number;
}): Promise<LegalUpdateSourceRecordListResponse> {
  const qs = new URLSearchParams();
  if (input?.sourceKey) qs.set("source_key", input.sourceKey);
  if (input?.updateType) qs.set("update_type", input.updateType);
  if (input?.statuteId) qs.set("statute_id", input.statuteId);
  if (input?.summaryStatus) qs.set("summary_status", input.summaryStatus);
  if (input?.sinceDate) qs.set("since_date", input.sinceDate);
  if (input?.untilDate) qs.set("until_date", input.untilDate);
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiRequest(
    `/api/statutes/legal-updates/source-records${qs.toString() ? `?${qs.toString()}` : ""}`,
  );
}

export async function runLegalUpdateSourceSync(input?: {
  sourceKey?: string;
  limit?: number;
}): Promise<LegalUpdateSourceRunRecord> {
  const sourceKey = input?.sourceKey ?? "prs_acts_parliament";
  const qs = new URLSearchParams();
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiRequest(
    `/api/statutes/legal-updates/sources/${encodeURIComponent(sourceKey)}/sync${
      qs.toString() ? `?${qs.toString()}` : ""
    }`,
    { method: "POST" },
  );
}

export async function fetchStatuteAmendmentHistory(
  statuteId: string,
): Promise<StatuteAmendmentHistoryResponse> {
  return apiRequest(
    `/api/statutes/${encodeURIComponent(statuteId)}/amendment-history`,
  );
}

export type CaseTrackingProviderStatus = {
  enabled: boolean;
  provider: string;
  configured: boolean;
  reason: string | null;
  scheduled_sync_eligible?: boolean;
  scheduled_sync_disabled_reason?: "tracking_disabled" | "provider_not_configured" | "configured_test_tenant" | "synthetic_test_tenant" | null;
  scheduled_sync_local_time?: string;
  scheduled_sync_window_end_local_time?: string;
  scheduled_sync_timezone?: string;
  performs_external_probe?: boolean;
  provider_prepaid_balance_checked?: boolean;
  workspace_monthly_spend_minor?: number;
  workspace_monthly_reserved_minor?: number;
  workspace_monthly_limit_minor?: number | null;
  workspace_monthly_remaining_minor?: number | null;
  workspace_monthly_limit_unlimited?: boolean;
  workspace_monthly_budget_scope?: "account" | "provider";
  workspace_monthly_limit_currency?: string;
  workspace_monthly_limit_policy_source?: string;
};

export type CaseTrackingSearchInput = {
  query?: string | null;
  cnr_number?: string | null;
  case_number?: string | null;
  court_code?: string | null;
  state?: string | null;
  court_name?: string | null;
};

export type CaseTrackingExistingMatter = {
  matter_id: string;
  matter_code: string | null;
  title: string;
  status: string;
};

export type CaseTrackingSearchResult = {
  provider: string;
  cnr_number: string | null;
  case_number: string | null;
  court_code: string | null;
  court_name: string | null;
  case_title: string;
  party_names: string[];
  current_status: string | null;
  current_stage: string | null;
  next_hearing_on: string | null;
  source_url: string | null;
  provenance_label: string;
  /** Visible Matters that already record this case's CNR (server-owned; optional on the wire). */
  existing_matters?: CaseTrackingExistingMatter[];
  /** Whether the scoped Matter already tracks this case (optional on the wire). */
  linked_to_matter?: boolean;
};

/**
 * Present only when an automated verification request that opted in was
 * answered from a verification fixture's stored provider lookup retrieved at
 * most `max_age_seconds` ago. Human requests never receive replayed results.
 */
export type CaseTrackingSearchReplay = {
  status: "served";
  fixture_key: string;
  provider_call_performed: false;
  evidence_captured_at: string;
  evidence_age_seconds: number;
  max_age_seconds: number;
  snapshot_sha256: string;
};

export type CaseTrackingSearchResponse = {
  provider: string;
  results: CaseTrackingSearchResult[];
  /** Optional on the wire; null for every live lookup. */
  replay?: CaseTrackingSearchReplay | null;
};

export type TrackedCaseRecord = {
  id: string;
  provider: string;
  cnr_number: string | null;
  case_number: string | null;
  court_code: string | null;
  court_name: string | null;
  case_title: string;
  party_names: string[];
  current_status: string | null;
  current_stage: string | null;
  next_hearing_on: string | null;
  last_provider_checked_at: string | null;
  last_provider_attempted_at: string | null;
  last_provider_successful_at: string | null;
  next_provider_refresh_at: string | null;
  freshness_status: "fresh" | "stale" | "never_succeeded" | "disabled" | "quarantined";
  response_class: string | null;
  last_operation_id: string | null;
  provider_health: "healthy" | "degraded" | "unhealthy" | "disabled" | "quarantined";
  manual_refresh_allowed: boolean;
  manual_refresh_disabled_reason: string | null;
  refresh_cost_minor: number;
  refresh_currency: string;
  last_error: string | null;
  metadata: Record<string, unknown>;
};

export type CaseTrackingBookmarkRecord = {
  id: string;
  company_id: string;
  tracked_case_id: string;
  created_by_membership_id: string;
  matter_id: string | null;
  /** Linked Matter's code; null when unlinked or no longer visible to the reader. */
  matter_code?: string | null;
  name: string | null;
  notification_enabled: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  tracked_case: TrackedCaseRecord;
  update_count: number;
};

export type CaseTrackingBookmarkListResponse = {
  bookmarks: CaseTrackingBookmarkRecord[];
  /** Present on a paged read when more matches follow. */
  next_cursor?: string | null;
  /** Server count of every match; only when include_total was requested. */
  total_count?: number | null;
};

export type CaseTrackingBookmarkInput = {
  provider?: string;
  cnr_number?: string | null;
  case_number?: string | null;
  court_code?: string | null;
  court_name?: string | null;
  case_title: string;
  party_names?: string[];
  current_status?: string | null;
  current_stage?: string | null;
  next_hearing_on?: string | null;
  matter_id?: string | null;
  name?: string | null;
  notification_enabled?: boolean;
  metadata?: Record<string, unknown>;
};

export type CaseTrackingUpdateType =
  | "new_order"
  | "new_judgment"
  | "hearing_update"
  | "status_change"
  | "case_metadata_change";

export type CaseTrackingUpdateRecord = {
  id: string;
  company_id: string;
  tracked_case_id: string;
  update_type: CaseTrackingUpdateType;
  source_record_key: string;
  title: string;
  summary: string | null;
  ai_summary: Record<string, unknown> | null;
  source_url: string | null;
  order_date: string | null;
  hearing_date: string | null;
  provider_metadata: Record<string, unknown>;
  created_at: string;
};

export type CaseTrackingUpdateListResponse = {
  updates: CaseTrackingUpdateRecord[];
};

export type CaseTrackingRefreshResponse = {
  bookmark: CaseTrackingBookmarkRecord;
  created_updates: CaseTrackingUpdateRecord[];
  delivery_status: "in_app_only";
};

export async function fetchCaseTrackingStatus(): Promise<CaseTrackingProviderStatus> {
  return apiRequest("/api/case-tracking/status");
}

export async function fetchCaseTrackingSupportMatrix(): Promise<CaseTrackingSupportMatrixTenantResponse> {
  const data = await apiRequest<unknown>("/api/case-tracking/support-matrix");
  return caseTrackingSupportMatrixTenantResponse.parse(data);
}

export async function searchTrackedCases(
  input: CaseTrackingSearchInput,
): Promise<CaseTrackingSearchResponse> {
  return apiRequest("/api/case-tracking/search", {
    method: "POST",
    body: input,
  });
}

export async function createCaseTrackingBookmark(
  input: CaseTrackingBookmarkInput,
): Promise<CaseTrackingBookmarkRecord> {
  return apiRequest("/api/case-tracking/bookmarks", {
    method: "POST",
    body: input,
  });
}

/**
 * Without params: every active bookmark (complete list). With `limit` or
 * `cursor`: one server page; `q` searches Matter code, CNR, case number,
 * title, bookmark name and parties on the server, across every page.
 */
export async function listCaseTrackingBookmarks(params?: {
  q?: string;
  limit?: number;
  cursor?: string | null;
  include_total?: boolean;
}): Promise<CaseTrackingBookmarkListResponse> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.include_total) qs.set("include_total", "true");
  const query = qs.toString();
  return apiRequest(query ? `/api/case-tracking/bookmarks?${query}` : "/api/case-tracking/bookmarks");
}

export async function updateCaseTrackingBookmark(
  bookmarkId: string,
  input: { name?: string | null; notification_enabled?: boolean; is_archived?: boolean },
): Promise<CaseTrackingBookmarkRecord> {
  return apiRequest(`/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}`, {
    method: "PATCH",
    body: input,
  });
}

export async function refreshCaseTrackingBookmark(
  bookmarkId: string,
): Promise<CaseTrackingRefreshResponse> {
  return apiRequest(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/refresh`,
    { method: "POST" },
  );
}

export async function listCaseTrackingUpdates(
  bookmarkId: string,
): Promise<CaseTrackingUpdateListResponse> {
  return apiRequest(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/updates`,
  );
}

export type MatterStatuteReferenceRecord = {
  id: string;
  matter_id: string;
  section_id: string;
  statute_id: string;
  statute_short_name: string;
  section_number: string;
  section_label: string | null;
  section_url: string | null;
  // The attached provision's own status; "repealed" is never current law.
  legal_status: string;
  relevance: "cited" | "opposing" | "context";
  notes: string | null;
  created_at: string;
};

export type MatterStatuteReferenceListResponse = {
  matter_id: string;
  references: MatterStatuteReferenceRecord[];
};

export async function listMatterStatuteReferences(
  matterId: string,
): Promise<MatterStatuteReferenceListResponse> {
  return apiRequest(`/api/matters/${matterId}/statute-references`);
}

export async function addMatterStatuteReference(
  matterId: string,
  payload: {
    section_id: string;
    relevance?: "cited" | "opposing" | "context";
    notes?: string;
  },
): Promise<MatterStatuteReferenceRecord> {
  // BUG-017 (Ram 2026-04-26 fix): pass the raw object — apiRequest's
  // serializer JSON.stringifies non-FormData bodies once. The earlier
  // `body: JSON.stringify(payload)` was double-encoding into a JSON
  // string, which FastAPI rejected with "Input should be a valid
  // dictionary or object" (422).
  return apiRequest(`/api/matters/${matterId}/statute-references`, {
    method: "POST",
    body: payload,
  });
}

export async function deleteMatterStatuteReference(
  matterId: string,
  referenceId: string,
): Promise<void> {
  await apiRequest(
    `/api/matters/${matterId}/statute-references/${referenceId}`,
    { method: "DELETE" },
  );
}

// Slice D admin surface (MOD-TS-001-E, 2026-04-25 follow-up).
// Read-only listing of every judge alias for the admin audit page.
export type JudgeAliasRecord = {
  id: string;
  judge_id: string;
  judge_full_name: string;
  court_id: string;
  court_short_name: string;
  alias_text: string;
  source: string;
  created_at: string;
};

export type JudgeAliasListResponse = {
  aliases: JudgeAliasRecord[];
  judge_count: number;
  alias_count: number;
};

export async function listJudgeAliases(): Promise<JudgeAliasListResponse> {
  return apiRequest("/api/courts/judges/aliases");
}

export type JudgeMappingCandidate = {
  id: string;
  full_name: string;
  court_id: string;
};

export type JudgeMappingReview = {
  id: string;
  authority_document_id: string;
  authority_title: string;
  court_id: string | null;
  court_name: string | null;
  raw_judge_name: string;
  source_ordinal: number;
  reason: string;
  status: string;
  resolver_version: string;
  candidates: JudgeMappingCandidate[];
  resolved_judge_id: string | null;
  resolution_note: string | null;
  record_version: number;
  created_at: string;
  updated_at: string;
};

export type JudgeIdentityRecord = {
  id: string;
  court_id: string;
  full_name: string;
  source_name: string | null;
  source_url: string | null;
  source_reference: string | null;
  identity_version: number;
  record_version: number;
  merged_into_judge_id: string | null;
  is_active: boolean;
  /** Present on catalogue listings so the picker can name the court. */
  court_name?: string | null;
  court_short_name?: string | null;
};

export type BenchIdentityRecord = {
  id: string;
  court_id: string;
  court_name: string;
  court_short_name: string;
  name: string;
  seat_city: string | null;
  source_name: string | null;
  source_url: string | null;
  source_reference: string | null;
  record_version: number;
};

// An active court the bench search names that has no catalogued seat yet.
export type CourtWithoutBenchesRecord = {
  id: string;
  name: string;
  short_name: string;
};

export async function listJudgeMappingReviews(
  status = "open",
  limit = 100,
): Promise<{
  reviews: JudgeMappingReview[];
  returned_count: number;
  limit: number;
  has_more: boolean;
}> {
  const query = new URLSearchParams({ status, limit: String(limit) });
  return apiRequest(`/api/judge-mapping/reviews?${query.toString()}`);
}

export async function listCuratorJudges(params: {
  courtId?: string;
  q?: string;
  limit?: number;
} = {}): Promise<{
  judges: JudgeIdentityRecord[];
  returned_count: number;
  total_count: number;
  limit: number;
  has_more: boolean;
}> {
  const query = new URLSearchParams();
  if (params.courtId) query.set("court_id", params.courtId);
  if (params.q) query.set("q", params.q);
  query.set("limit", String(params.limit ?? 100));
  return apiRequest(`/api/judge-mapping/catalog/judges?${query.toString()}`);
}

export async function listCuratorBenches(params: {
  courtId?: string;
  q?: string;
  limit?: number;
} = {}): Promise<{
  benches: BenchIdentityRecord[];
  returned_count: number;
  total_count: number;
  limit: number;
  has_more: boolean;
  courts_without_benches: CourtWithoutBenchesRecord[];
  courts_without_benches_total: number;
}> {
  const query = new URLSearchParams();
  if (params.courtId) query.set("court_id", params.courtId);
  if (params.q) query.set("q", params.q);
  query.set("limit", String(params.limit ?? 100));
  return apiRequest(`/api/judge-mapping/catalog/benches?${query.toString()}`);
}

export async function resolveJudgeMappingReview(
  reviewId: string,
  payload: { judge_id: string; expected_record_version: number; note: string },
): Promise<JudgeMappingReview> {
  return apiRequest(
    `/api/judge-mapping/reviews/${encodeURIComponent(reviewId)}/resolve`,
    { method: "POST", body: payload },
  );
}

export async function createJudgeAlias(
  judgeId: string,
  payload: {
    alias_text: string;
    source: "manual_curator" | "official_court" | "source_correction";
    source_url?: string | null;
    source_evidence_text?: string | null;
  },
): Promise<unknown> {
  return apiRequest(
    `/api/judge-mapping/judges/${encodeURIComponent(judgeId)}/aliases`,
    { method: "POST", body: payload },
  );
}

export async function createBenchAlias(
  benchId: string,
  payload: {
    alias_text: string;
    source: "manual_curator" | "official_court" | "source_correction";
    source_url?: string | null;
  },
): Promise<unknown> {
  return apiRequest(
    `/api/judge-mapping/benches/${encodeURIComponent(benchId)}/aliases`,
    { method: "POST", body: payload },
  );
}

export async function mergeJudgeIdentities(
  sourceJudgeId: string,
  payload: {
    destination_judge_id: string;
    expected_source_version: number;
    expected_destination_version: number;
    reason: string;
  },
): Promise<JudgeIdentityRecord> {
  return apiRequest(
    `/api/judge-mapping/judges/${encodeURIComponent(sourceJudgeId)}/merge`,
    { method: "POST", body: payload },
  );
}

export async function reprocessJudgeAuthority(authorityId: string): Promise<{
  authority_document_id: string;
  mapped: number;
  inserted: number;
  collisions: number;
  unresolved: number;
  review_ids: string[];
}> {
  return apiRequest(
    `/api/judge-mapping/authorities/${encodeURIComponent(authorityId)}/reprocess`,
    { method: "POST" },
  );
}

// --- LW-S5: employee directory + secure setup/reset links ---

export type EmployeeEmploymentStatus = "invited" | "active" | "inactive" | "offboarding";
export type EmployeeRole = "owner" | "admin" | "partner" | "member" | "paralegal" | "viewer";
export type AssignableEmployeeRole = Exclude<EmployeeRole, "owner">;

export type CompanyUserRecord = {
  membership_id: string;
  role: EmployeeRole;
  membership_active: boolean;
  user_id: string;
  email: string;
  full_name: string;
  user_active: boolean;
  created_at: string;
};

export type CompanyUsersResponse = {
  company_id: string;
  company_slug: string;
  users: CompanyUserRecord[];
};

/**
 * List the current tenant's memberships for ordinary authenticated workflows.
 *
 * This is intentionally distinct from the employee-administration directory:
 * `/current/employees` requires `company:manage_users`, while person pickers
 * are also used by partners and other non-manager roles.
 */
export async function listCompanyUsers(): Promise<CompanyUsersResponse> {
  return apiRequest<CompanyUsersResponse>("/api/companies/current/users");
}

export type EmployeeRecord = {
  company_id: string;
  membership_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: EmployeeRole;
  custom_role_id: string | null;
  custom_role_name: string | null;
  membership_active: boolean;
  user_active: boolean;
  mobile: string | null;
  designation: string | null;
  department: string | null;
  employee_code: string | null;
  manager_membership_id: string | null;
  manager_name: string | null;
  joined_on: string | null;
  employment_status: EmployeeEmploymentStatus;
  last_login_at: string | null;
  setup_sent_at: string | null;
  setup_completed_at: string | null;
  password_reset_sent_at: string | null;
  force_password_change: boolean;
  created_at: string;
  updated_at: string;
};

export type EmployeeTokenDelivery = {
  delivered: boolean;
  delivery_error: string | null;
  expires_at: string;
  debug_token: string | null;
};

export type EmployeeCreateResult = {
  employee: EmployeeRecord;
  setup: EmployeeTokenDelivery;
};

export type EmployeeImportRowStatus = "valid" | "invalid" | "created" | "failed";
export type EmployeeImportJobStatus =
  | "previewed"
  | "committing"
  | "committed"
  | "cancelled"
  | "failed";

export type EmployeeImportRowPreview = {
  id: string;
  row_number: number;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown>;
  errors: string[];
  status: EmployeeImportRowStatus;
  created_membership_id: string | null;
};

export type EmployeeImportJob = {
  id: string;
  company_id: string;
  filename: string;
  content_type: string | null;
  status: EmployeeImportJobStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  created_count: number;
  failed_count: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  committed_at: string | null;
  cancelled_at: string | null;
  rows: EmployeeImportRowPreview[];
};

export type EmployeeImportCommitResult = {
  job: EmployeeImportJob;
  created_employees: EmployeeCreateResult[];
};

export type EmployeeOffboardingObject = {
  object_type: string;
  id: string;
  label: string;
  relation: string;
  supported: boolean;
  matter_id: string | null;
};

export type EmployeeOffboardingPreview = {
  employee: EmployeeRecord;
  reassign_to: EmployeeRecord | null;
  supported_objects: EmployeeOffboardingObject[];
  unsupported_objects: EmployeeOffboardingObject[];
  supported_counts: Record<string, number>;
  unsupported_counts: Record<string, number>;
  blockers: string[];
  can_commit: boolean;
};

export type EmployeeOffboardingCommitResult = {
  employee: EmployeeRecord;
  reassigned_to: EmployeeRecord;
  preview: EmployeeOffboardingPreview;
  deactivated: boolean;
  sessions_revoked: boolean;
};

export type EmployeeAuditEvent = {
  id: string;
  action: string;
  actor_membership_id: string | null;
  actor_label: string | null;
  target_type: string;
  target_id: string | null;
  result: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type EmployeeAuditResult = {
  employee: EmployeeRecord;
  events: EmployeeAuditEvent[];
};

export type EmployeeListResult = {
  employees: EmployeeRecord[];
};

export type CapabilityRecord = {
  capability: string;
  group: string;
  label: string;
  owner_only: boolean;
  // True when the capability can be granted via a custom role.
  // False covers both owner-only and the non-delegable administrative
  // capabilities. The admin/roles UI uses this to disable selection
  // before submit so the backend never has to reject the payload.
  // Optional in the wire shape — older API responses omit it. Treat
  // missing as `true` (delegable) to preserve existing behaviour.
  custom_role_delegable?: boolean;
  // Human-readable explanation for why a capability is undelegable.
  // `null` (or absent) when the capability can be assigned via a
  // custom role.
  protected_reason?: string | null;
  // What the capability lets a member do, where the label alone is
  // ambiguous (for example documents:delete).
  description?: string | null;
};

export type CapabilityCatalogResult = {
  capabilities: CapabilityRecord[];
};

export type CustomRoleRecord = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  description: string | null;
  base_role: AssignableEmployeeRole | null;
  permissions: string[];
  is_system: boolean;
  is_active: boolean;
  assigned_count: number;
  created_by_membership_id: string | null;
  updated_by_membership_id: string | null;
  created_at: string;
  updated_at: string;
};

export type CustomRoleListResult = {
  roles: CustomRoleRecord[];
};

export type EmployeeListParams = {
  q?: string;
  role?: EmployeeRole | "";
  status?: EmployeeEmploymentStatus | "";
  department?: string;
};

export async function listEmployees(params?: EmployeeListParams): Promise<EmployeeListResult> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.role) qs.set("role", params.role);
  if (params?.status) qs.set("status", params.status);
  if (params?.department) qs.set("department", params.department);
  return apiRequest<EmployeeListResult>(
    `/api/companies/current/employees${qs.toString() ? `?${qs.toString()}` : ""}`,
  );
}

export async function createEmployee(input: {
  fullName: string;
  email: string;
  role: AssignableEmployeeRole;
  mobile?: string | null;
  designation?: string | null;
  department?: string | null;
  employeeCode?: string | null;
  managerMembershipId?: string | null;
  joinedOn?: string | null;
}): Promise<EmployeeCreateResult> {
  return apiRequest<EmployeeCreateResult>("/api/companies/current/employees", {
    method: "POST",
    body: {
      full_name: input.fullName,
      email: input.email,
      role: input.role,
      mobile: input.mobile ?? null,
      designation: input.designation ?? null,
      department: input.department ?? null,
      employee_code: input.employeeCode ?? null,
      manager_membership_id: input.managerMembershipId ?? null,
      joined_on: input.joinedOn ?? null,
    },
  });
}

export async function updateEmployee(input: {
  membershipId: string;
  fullName?: string;
  role?: AssignableEmployeeRole;
  mobile?: string | null;
  designation?: string | null;
  department?: string | null;
  employeeCode?: string | null;
  managerMembershipId?: string | null;
  joinedOn?: string | null;
  employmentStatus?: EmployeeEmploymentStatus;
}): Promise<EmployeeRecord> {
  return apiRequest<EmployeeRecord>(
    `/api/companies/current/employees/${input.membershipId}`,
    {
      method: "PATCH",
      body: {
        full_name: input.fullName,
        role: input.role,
        mobile: input.mobile,
        designation: input.designation,
        department: input.department,
        employee_code: input.employeeCode,
        manager_membership_id: input.managerMembershipId,
        joined_on: input.joinedOn,
        employment_status: input.employmentStatus,
      },
    },
  );
}

export async function resendEmployeeSetup(membershipId: string): Promise<EmployeeTokenDelivery> {
  return apiRequest<EmployeeTokenDelivery>(
    `/api/companies/current/employees/${membershipId}/resend-setup`,
    { method: "POST" },
  );
}

export async function resetEmployeePassword(membershipId: string): Promise<EmployeeTokenDelivery> {
  return apiRequest<EmployeeTokenDelivery>(
    `/api/companies/current/employees/${membershipId}/reset-password`,
    { method: "POST" },
  );
}

export async function listEmployeeAudit(
  membershipId: string,
): Promise<EmployeeAuditResult> {
  return apiRequest<EmployeeAuditResult>(
    `/api/companies/current/employees/${membershipId}/audit`,
  );
}

// BUG-048 (Hari 2026-05-11): admin matter-access fan-out per
// employee. Read happens via this endpoint; the per-matter
// grant/revoke calls below reuse the existing matter-scoped
// endpoints so audit + RBAC + validation are unchanged.
export type EmployeeMatterAccessRow = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  restricted_access: boolean;
  has_grant: boolean;
  grant_id: string | null;
  is_assignee: boolean;
  is_walled: boolean;
};

export type EmployeeMatterAccessResult = {
  membership_id: string;
  matters: EmployeeMatterAccessRow[];
};

export async function listEmployeeMatterAccess(
  membershipId: string,
): Promise<EmployeeMatterAccessResult> {
  return apiRequest<EmployeeMatterAccessResult>(
    `/api/companies/current/employees/${membershipId}/matter-access`,
  );
}

export async function setMatterRestrictedAccess(input: {
  matterId: string;
  restricted: boolean;
}): Promise<{ matter_id: string; restricted_access: boolean }> {
  return apiRequest<{ matter_id: string; restricted_access: boolean }>(
    `/api/matters/${input.matterId}/access/restricted`,
    { method: "POST", body: { restricted: input.restricted } },
  );
}

export async function grantMatterAccess(input: {
  matterId: string;
  membershipId: string;
  reason?: string | null;
}): Promise<{ id: string; matter_id: string; membership_id: string }> {
  return apiRequest<{ id: string; matter_id: string; membership_id: string }>(
    `/api/matters/${input.matterId}/access/grants`,
    {
      method: "POST",
      body: {
        membership_id: input.membershipId,
        access_level: "member",
        reason: input.reason ?? null,
      },
    },
  );
}

export async function revokeMatterAccess(input: {
  matterId: string;
  grantId: string;
}): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${input.matterId}/access/grants/${input.grantId}`,
    { method: "DELETE" },
  );
}

export async function previewEmployeeOffboarding(input: {
  membershipId: string;
  reassignToMembershipId?: string | null;
  notes?: string | null;
}): Promise<EmployeeOffboardingPreview> {
  return apiRequest<EmployeeOffboardingPreview>(
    `/api/companies/current/employees/${input.membershipId}/offboarding/preview`,
    {
      method: "POST",
      body: {
        reassign_to_membership_id: input.reassignToMembershipId ?? null,
        notes: input.notes ?? null,
      },
    },
  );
}

export async function commitEmployeeOffboarding(input: {
  membershipId: string;
  reassignToMembershipId: string;
  notes?: string | null;
}): Promise<EmployeeOffboardingCommitResult> {
  return apiRequest<EmployeeOffboardingCommitResult>(
    `/api/companies/current/employees/${input.membershipId}/offboarding/commit`,
    {
      method: "POST",
      body: {
        reassign_to_membership_id: input.reassignToMembershipId,
        deactivate: true,
        revoke_sessions: true,
        notes: input.notes ?? null,
      },
    },
  );
}

export async function downloadEmployeeImportTemplate(
  format: "csv" | "xlsx",
): Promise<Blob> {
  const response = await fetchBlobWithTimeout(
    `${API_BASE_URL}/api/companies/current/employees/import-template?format=${format}`,
    {
      method: "GET",
      credentials: "include",
      headers: { Accept: format === "csv" ? "text/csv" : "application/octet-stream" },
    },
  );
  if (!response.ok) {
    throw new Error(`Template download failed (${response.status}).`);
  }
  return response.blob;
}

export async function previewEmployeeImport(file: File): Promise<EmployeeImportJob> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<EmployeeImportJob>(
    "/api/companies/current/employees/imports/preview",
    { method: "POST", body },
  );
}

export async function commitEmployeeImport(
  jobId: string,
): Promise<EmployeeImportCommitResult> {
  return apiRequest<EmployeeImportCommitResult>(
    `/api/companies/current/employees/imports/${jobId}/commit`,
    { method: "POST" },
  );
}

export async function cancelEmployeeImport(jobId: string): Promise<EmployeeImportJob> {
  return apiRequest<EmployeeImportJob>(
    `/api/companies/current/employees/imports/${jobId}/cancel`,
    { method: "POST" },
  );
}

export async function listCapabilityCatalog(): Promise<CapabilityCatalogResult> {
  return apiRequest<CapabilityCatalogResult>("/api/companies/current/capabilities");
}

export async function listCustomRoles(params?: {
  includeInactive?: boolean;
}): Promise<CustomRoleListResult> {
  const qs = new URLSearchParams();
  if (params?.includeInactive) qs.set("include_inactive", "true");
  return apiRequest<CustomRoleListResult>(
    `/api/companies/current/roles${qs.toString() ? `?${qs.toString()}` : ""}`,
  );
}

export async function createCustomRole(input: {
  name: string;
  description?: string | null;
  baseRole?: AssignableEmployeeRole | null;
  permissions: string[];
}): Promise<CustomRoleRecord> {
  return apiRequest<CustomRoleRecord>("/api/companies/current/roles", {
    method: "POST",
    body: {
      name: input.name,
      description: input.description ?? null,
      base_role: input.baseRole ?? null,
      permissions: input.permissions,
    },
  });
}

export async function updateCustomRole(input: {
  roleId: string;
  name?: string;
  description?: string | null;
  baseRole?: AssignableEmployeeRole | null;
  permissions?: string[];
  isActive?: boolean;
}): Promise<CustomRoleRecord> {
  return apiRequest<CustomRoleRecord>(`/api/companies/current/roles/${input.roleId}`, {
    method: "PATCH",
    body: {
      name: input.name,
      description: input.description,
      base_role: input.baseRole,
      permissions: input.permissions,
      is_active: input.isActive,
    },
  });
}

export async function deleteCustomRole(roleId: string): Promise<CustomRoleRecord> {
  return apiRequest<CustomRoleRecord>(`/api/companies/current/roles/${roleId}`, {
    method: "DELETE",
  });
}

export async function assignEmployeeCustomRole(input: {
  membershipId: string;
  customRoleId: string | null;
}): Promise<EmployeeRecord> {
  return apiRequest<EmployeeRecord>(
    `/api/companies/current/employees/${input.membershipId}/role`,
    {
      method: "POST",
      body: { custom_role_id: input.customRoleId },
    },
  );
}

// --- Sprint 8c BG-026: teams + team scoping ---

export type TeamKind = "team" | "department" | "practice_area";

export type TeamMember = {
  id: string;
  team_id: string;
  membership_id: string;
  member_name: string;
  member_email: string;
  is_lead: boolean;
  created_at: string;
};

export type Team = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  description: string | null;
  kind: TeamKind;
  is_active: boolean;
  member_count: number;
  members: TeamMember[];
  created_at: string;
  updated_at: string;
};

export type TeamListResult = {
  teams: Team[];
  team_scoping_enabled: boolean;
};

export async function listTeams(options?: { signal?: AbortSignal }): Promise<TeamListResult> {
  return apiRequest("/api/teams/", { signal: options?.signal });
}

export async function createTeam(input: {
  name: string;
  slug: string;
  description?: string | null;
  kind?: TeamKind;
}): Promise<Team> {
  return apiRequest("/api/teams/", {
    method: "POST",
    body: {
      name: input.name,
      slug: input.slug,
      description: input.description ?? null,
      kind: input.kind ?? "team",
    },
  });
}

export async function updateTeam(input: {
  teamId: string;
  name?: string;
  description?: string | null;
  kind?: TeamKind;
  is_active?: boolean;
}): Promise<Team> {
  return apiRequest(`/api/teams/${input.teamId}`, {
    method: "PATCH",
    body: {
      name: input.name,
      description: input.description,
      kind: input.kind,
      is_active: input.is_active,
    },
  });
}

/** What deleting a team changes, and whether the server will allow it. */
export type TeamDeletionImpact = components["schemas"]["TeamDeletionImpact"];

export async function getTeamDeletionImpact(
  teamId: string,
  options?: { signal?: AbortSignal },
): Promise<TeamDeletionImpact> {
  return apiRequest(`/api/teams/${teamId}/deletion-impact`, { signal: options?.signal });
}

export async function deleteTeam(teamId: string): Promise<void> {
  await apiRequest(`/api/teams/${teamId}`, { method: "DELETE" });
}

export async function addTeamMember(input: {
  teamId: string;
  membershipId: string;
  isLead?: boolean;
}): Promise<Team> {
  return apiRequest(`/api/teams/${input.teamId}/members`, {
    method: "POST",
    body: { membership_id: input.membershipId, is_lead: input.isLead ?? false },
  });
}

export async function updateTeamMemberLead(input: {
  teamId: string;
  teamMembershipId: string;
  isLead: boolean;
}): Promise<Team> {
  return apiRequest(`/api/teams/${input.teamId}/members/${input.teamMembershipId}/lead`, {
    method: "PATCH",
    body: { is_lead: input.isLead },
  });
}

export async function removeTeamMember(input: {
  teamId: string;
  membershipId: string;
  expectedTeamMembershipId?: string;
}): Promise<Team> {
  const query = input.expectedTeamMembershipId
    ? `?${new URLSearchParams({ expected_team_membership_id: input.expectedTeamMembershipId })}`
    : "";
  return apiRequest(
    `/api/teams/${input.teamId}/members/${input.membershipId}${query}`,
    { method: "DELETE" },
  );
}

export async function setTeamScoping(enabled: boolean): Promise<{ enabled: boolean }> {
  return apiRequest("/api/teams/scoping", {
    method: "PUT",
    body: { enabled },
  });
}

// Assign or detach a team on a matter. Pass null to detach. The
// backend PATCH endpoint distinguishes "leave unchanged" (omit) from
// "detach" (explicit null) — we always send the field so callers get
// the latter behaviour.
export async function assignMatterTeam(input: {
  matterId: string;
  teamId: string | null;
  expectedUpdatedAt: string;
}): Promise<Matter> {
  const data = await apiRequest<unknown>(`/api/matters/${input.matterId}`, {
    method: "PATCH",
    body: {
      team_id: input.teamId,
      expected_updated_at: input.expectedUpdatedAt,
    },
  });
  return matter.parse(data);
}

export async function downloadMatterImportTemplate(
  format: "csv" | "xlsx",
): Promise<Blob> {
  const response = await fetchBlobWithTimeout(
    `${API_BASE_URL}/api/matters/imports/template?format=${format}`,
    { method: "GET", credentials: "include" },
  );
  if (!response.ok) throw new Error(`Matter template download failed (${response.status}).`);
  return response.blob;
}

export async function previewMatterImport(file: File): Promise<MatterImportJob> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<MatterImportJob>("/api/matters/imports/preview", {
    method: "POST",
    body,
  });
}

export async function getMatterImport(jobId: string): Promise<MatterImportJob> {
  return apiRequest<MatterImportJob>(`/api/matters/imports/${jobId}`);
}

export async function listMatterImports(input?: {
  q?: string;
  status?: MatterImportJobStatus | "all";
  limit?: number;
}): Promise<MatterImportHistory> {
  const qs = new URLSearchParams();
  if (input?.q?.trim()) qs.set("q", input.q.trim());
  if (input?.status && input.status !== "all") qs.set("status", input.status);
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiRequest<MatterImportHistory>(
    `/api/matters/imports/history${qs.toString() ? `?${qs.toString()}` : ""}`,
  );
}

export async function commitMatterImport(jobId: string): Promise<MatterImportCommitResult> {
  return apiRequest<MatterImportCommitResult>(`/api/matters/imports/${jobId}/commit`, {
    method: "POST",
  });
}

export async function cancelMatterImport(jobId: string): Promise<MatterImportJob> {
  return apiRequest<MatterImportJob>(`/api/matters/imports/${jobId}/cancel`, {
    method: "POST",
  });
}

export async function downloadMatterImportErrors(jobId: string): Promise<Blob> {
  const response = await fetchBlobWithTimeout(`${API_BASE_URL}/api/matters/imports/${jobId}/errors`, {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) throw new Error(`Matter error report download failed (${response.status}).`);
  return response.blob;
}

// --- Sprint 8b BG-025: GC intake queue ---

export type IntakeStatus =
  | "new"
  | "triaging"
  | "in_progress"
  | "completed"
  | "rejected";

export type IntakePriority = "low" | "medium" | "high" | "urgent";

export type IntakeCategory =
  | "contract_review"
  | "policy_question"
  | "litigation_support"
  | "compliance"
  | "employment"
  | "ip_trademark"
  | "m_and_a"
  | "regulatory"
  | "other";

export type IntakeRequest = {
  id: string;
  company_id: string;
  submitted_by_membership_id: string | null;
  submitted_by_name: string | null;
  assigned_to_membership_id: string | null;
  assigned_to_name: string | null;
  linked_matter_id: string | null;
  linked_matter_code: string | null;
  /** The server's answer to "would Promote succeed now" (status and link). */
  promotable: boolean;
  title: string;
  category: string;
  priority: IntakePriority;
  status: IntakeStatus;
  requester_name: string;
  requester_email: string | null;
  business_unit: string | null;
  description: string;
  desired_by: string | null;
  triage_notes: string | null;
  created_at: string;
  updated_at: string;
};

export async function listIntakeRequests(params?: {
  status?: IntakeStatus | null;
  assignedToMe?: boolean;
}): Promise<{ requests: IntakeRequest[] }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.assignedToMe) qs.set("assigned_to_me", "true");
  const path = qs.toString()
    ? `/api/intake/requests?${qs.toString()}`
    : "/api/intake/requests";
  return apiRequest(path);
}

export async function createIntakeRequest(input: {
  title: string;
  category: IntakeCategory;
  priority: IntakePriority;
  requesterName: string;
  requesterEmail?: string | null;
  businessUnit?: string | null;
  description: string;
  desiredBy?: string | null;
}): Promise<IntakeRequest> {
  return apiRequest("/api/intake/requests", {
    method: "POST",
    body: {
      title: input.title,
      category: input.category,
      priority: input.priority,
      requester_name: input.requesterName,
      requester_email: input.requesterEmail ?? null,
      business_unit: input.businessUnit ?? null,
      description: input.description,
      desired_by: input.desiredBy ?? null,
    },
  });
}

export async function updateIntakeRequest(input: {
  requestId: string;
  status?: IntakeStatus;
  priority?: IntakePriority;
  assignedToMembershipId?: string | null;
  triageNotes?: string | null;
}): Promise<IntakeRequest> {
  return apiRequest(`/api/intake/requests/${input.requestId}`, {
    method: "PATCH",
    body: {
      status: input.status,
      priority: input.priority,
      assigned_to_membership_id: input.assignedToMembershipId,
      triage_notes: input.triageNotes,
    },
  });
}

export async function promoteIntakeRequest(input: {
  requestId: string;
  matterCode: string;
  matterTitle?: string | null;
  practiceArea?: string | null;
  forumLevel?: "lower_court" | "high_court" | "supreme_court" | "tribunal";
}): Promise<IntakeRequest> {
  return apiRequest(`/api/intake/requests/${input.requestId}/promote`, {
    method: "POST",
    body: {
      matter_code: input.matterCode,
      matter_title: input.matterTitle ?? null,
      practice_area: input.practiceArea ?? null,
      forum_level: input.forumLevel ?? "high_court",
    },
  });
}

// --- Sprint 7 BG-020 / BG-021: research + corpus stats ---

export type AuthorityForumLevel =
  | "lower_court"
  | "high_court"
  | "supreme_court"
  | "tribunal";

export type AuthorityDocumentType = "judgment" | "order" | "statute" | "regulation" | "other";
export type AuthoritySearchMode =
  | "keyword"
  | "contextual"
  | "exact_citation"
  | "party"
  | "court"
  | "judge"
  | "act_section";

export type AuthoritySearchOutcome =
  | "results_found"
  | "no_matching_documents"
  | "corpus_unavailable"
  | "index_stale"
  | "provider_unavailable"
  | "permission_denied"
  | "query_invalid"
  | "request_timed_out"
  | "offset_out_of_range"
  | "unreadable_filtered";

// PG-006 Phase 1B (2026-05-01) — good-law signal carried alongside
// every search result so the result card can surface a treatment
// badge in one render (no per-row N+1 fetch).
export type AuthorityCitationTreatment =
  | "followed"
  | "distinguished"
  | "overruled"
  | "doubted"
  | "reversed"
  | "dissented"
  | "considered"
  | "neutral";

export type SourceActionContract = {
  state: "available" | "missing" | "unverified" | "blocked" | "quarantined";
  label: string;
  open_url: string | null;
  source_reference: string | null;
  reason: string | null;
  opens_new_tab: boolean;
};

export type AuthoritySearchResult = {
  authority_document_id: string;
  title: string;
  court_name: string;
  forum_level: AuthorityForumLevel;
  document_type: AuthorityDocumentType;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  bench_name: string | null;
  summary: string;
  source: string;
  source_reference: string | null;
  source_action: SourceActionContract | null;
  snippet: string;
  score: number;
  matched_terms: string[];
  relevance_reason: string | null;
  worst_treatment: AuthorityCitationTreatment | null;
  adverse_count: number;
};

export type AuthorityContextualQueryPlan = {
  key_facts: string[];
  likely_issues: string[];
  statutes_or_sections: string[];
  procedural_posture: string[];
  jurisdiction_hints: string[];
  timing_signals: string[];
  planned_query: string;
};

export async function searchAuthorities(input: {
  query: string;
  mode?: AuthoritySearchMode;
  limit?: number;
  // PG-110 (2026-05-01) & BUG-087: pagination + full language filter.
  offset?: number;
  language?: string;
  // Judgments and orders under 3,000 characters are left out of a search
  // unless this is true (the server's default is false).
  includeShort?: boolean;
  forumLevel?: AuthorityForumLevel | null;
  courtName?: string | null;
  documentType?: AuthorityDocumentType | null;
}): Promise<{
  query: string;
  mode: AuthoritySearchMode;
  provider: string;
  generated_at: string;
  results: AuthoritySearchResult[];
  contextual_plan: AuthorityContextualQueryPlan | null;
  coverage_notice: string | null;
  total_after_filter: number;
  offset: number;
    outcome: AuthoritySearchOutcome;
    diagnostics: Record<string, number | boolean>;
    corpus_coverage: {
      document_count: number;
      chunk_count: number;
      embedded_chunk_count: number;
      forum_counts: Record<string, number>;
      last_ingested_at: string | null;
      last_indexed_at: string | null;
      index_state: "current" | "stale" | "unavailable";
      scope_summary: string;
    };
  }> {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    try {
      return await apiRequest("/api/authorities/search", {
        method: "POST",
        signal: controller.signal,
        body: {
          query: input.query,
          mode: input.mode ?? "keyword",
          limit: input.limit ?? 10,
          offset: input.offset ?? 0,
          language: input.language ?? "en",
          forum_level: input.forumLevel ?? null,
          court_name: input.courtName ?? null,
          document_type: input.documentType ?? null,
          // Sent only when asked for: an ordinary search carries the same
          // body it always has, and the server leaves short ones out.
          ...(input.includeShort ? { include_short: true } : {}),
        },
      });
    } finally {
      window.clearTimeout(timeout);
    }
  }

export type IndianKanoonReadiness = {
  provider: "indian-kanoon";
  state:
    | "blocked_disabled"
    | "blocked_missing_config"
    | "blocked_terms"
    | "blocked_costs"
    | "blocked_budget"
    | "ready";
  configured: boolean;
  enabled: boolean;
  external_calls_enabled: boolean;
  missing_config_names: string[];
  invalid_terms_config: string[];
  missing_approval_keys: string[];
  missing_cost_categories: string[];
  permitted_uses: string[];
  daily_budget_minor: number;
  monthly_budget_minor: number;
  retention_days: number;
  terms_owner: string | null;
  terms_approved_at: string | null;
  terms_expires_at: string | null;
  kill_switch_name: "INDIAN_KANOON_ENABLED";
  attribution: {
    label: "Powered by Indian Kanoon";
    provider_url: string;
    terms_url: string;
    logo_required: boolean;
  };
  limitations: string[];
};

export type IndianKanoonSearchResult = {
  document_id: string;
  title: string;
  publisher: string;
  jurisdiction: string;
  issuing_body: string | null;
  source_category: string;
  document_type: string;
  decision_or_publication_date: string | null;
  canonical_citation: string | null;
  authority_status: string;
  binding_status: string;
  canonical_url: string;
  source_action: SourceActionContract;
  attribution: IndianKanoonReadiness["attribution"];
  rank: number;
  headline: string | null;
};

export type IndianKanoonSearchResponse = {
  query: string;
  page_number: number;
  returned_count: number;
  results: IndianKanoonSearchResult[];
  call: {
    cached: boolean;
    stale: boolean;
    freshness_warning: string | null;
    retrieved_at: string;
    estimated_cost_minor: number;
    currency: "INR";
    cost_category: string;
    cost_basis: "verified_actual" | "fresh_cache" | "stale_cache";
  };
  attribution: IndianKanoonReadiness["attribution"];
  disclaimer: string;
};

export async function fetchIndianKanoonReadiness(): Promise<IndianKanoonReadiness> {
  return apiRequest("/api/authorities/providers/indian-kanoon/readiness");
}

export async function searchIndianKanoon(input: {
  query: string;
  pageNumber?: number;
  maxResults?: number;
}): Promise<IndianKanoonSearchResponse> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    return await apiRequest("/api/authorities/providers/indian-kanoon/search", {
      method: "POST",
      signal: controller.signal,
      body: {
        query: input.query,
        page_number: input.pageNumber ?? 0,
        max_results: input.maxResults ?? 20,
      },
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

export type AuthorityResearchReport = {
  id: string;
  company_id: string;
  created_by_membership_id: string | null;
  name: string;
  query: string;
  mode: AuthoritySearchMode;
  criteria: Record<string, string | number | boolean | null>;
  results: Array<{
    authority_document_id: string;
    title: string;
    court_name: string;
    forum_level: string;
    document_type: string;
    decision_date: string | null;
    case_reference: string | null;
    neutral_citation: string | null;
    source: string;
    source_reference: string | null;
    source_action: SourceActionContract;
  }>;
  analysis_version: string;
  generated_at: string;
  created_at: string;
};

export async function createAuthorityResearchReport(input: {
  name: string;
  query: string;
  mode: AuthoritySearchMode;
  resultIds: string[];
  criteria: Record<string, string | number | boolean | null>;
}): Promise<AuthorityResearchReport> {
  return apiRequest("/api/authorities/research-reports", {
    method: "POST",
    body: {
      name: input.name,
      query: input.query,
      mode: input.mode,
      result_ids: input.resultIds,
      criteria: input.criteria,
    },
  });
}

export async function fetchAuthorityResearchReports(): Promise<{
  reports: AuthorityResearchReport[];
}> {
  return apiRequest("/api/authorities/research-reports");
}

export type AuthorityCorpusStats = {
  document_count: number;
  chunk_count: number;
  embedded_chunk_count: number;
  forum_counts: Record<string, number>;
  last_ingested_at: string | null;
};

export async function fetchAuthorityCorpusStats(): Promise<AuthorityCorpusStats> {
  return apiRequest<AuthorityCorpusStats>("/api/authorities/stats");
}

export async function createAuthorityAnnotation(input: {
  authorityId: string;
  kind: "note" | "flag" | "tag";
  title: string;
  body?: string | null;
}): Promise<unknown> {
  return apiRequest(
    `/api/authorities/documents/${input.authorityId}/annotations`,
    {
      method: "POST",
      body: {
        kind: input.kind,
        title: input.title,
        body: input.body ?? null,
      },
    },
  );
}

export type JudgmentAlertDocumentType = "judgment" | "order";

export type JudgmentAlertRule = {
  id: string;
  company_id: string;
  name: string;
  query_terms: string[];
  court_name: string | null;
  forum_level: AuthorityForumLevel | null;
  judge_name: string | null;
  practice_area: string | null;
  statute_terms: string[];
  document_types: JudgmentAlertDocumentType[];
  since_date: string | null;
  until_date: string | null;
  is_archived: boolean;
  created_by_membership_id: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type JudgmentAlertAuthority = {
  authority_document_id: string;
  title: string;
  court_name: string;
  forum_level: string;
  document_type: string;
  citation_reference: string | null;
  decision_date: string | null;
  match_reason: string;
  source: string;
  source_reference: string | null;
  snippet: string | null;
};

export type JudgmentAlert = {
  id: string;
  company_id: string;
  rule_id: string;
  is_read: boolean;
  read_at: string | null;
  dismissed_at: string | null;
  created_at: string;
  authority: JudgmentAlertAuthority;
};

export type JudgmentAlertRuleInput = {
  name: string;
  query_terms?: string[];
  court_name?: string | null;
  forum_level?: AuthorityForumLevel | null;
  judge_name?: string | null;
  practice_area?: string | null;
  statute_terms?: string[];
  document_types?: JudgmentAlertDocumentType[];
  since_date?: string | null;
  until_date?: string | null;
};

export async function listJudgmentAlertRules(): Promise<{
  rules: JudgmentAlertRule[];
}> {
  return apiRequest("/api/authorities/alerts/rules");
}

export async function createJudgmentAlertRule(
  input: JudgmentAlertRuleInput,
): Promise<JudgmentAlertRule> {
  return apiRequest("/api/authorities/alerts/rules", {
    method: "POST",
    body: {
      name: input.name,
      query_terms: input.query_terms ?? [],
      court_name: input.court_name ?? null,
      forum_level: input.forum_level ?? null,
      judge_name: input.judge_name ?? null,
      practice_area: input.practice_area ?? null,
      statute_terms: input.statute_terms ?? [],
      document_types: input.document_types ?? ["judgment", "order"],
      since_date: input.since_date ?? null,
      until_date: input.until_date ?? null,
    },
  });
}

export async function updateJudgmentAlertRule(
  ruleId: string,
  input: Partial<JudgmentAlertRuleInput> & { is_archived?: boolean },
): Promise<JudgmentAlertRule> {
  return apiRequest(`/api/authorities/alerts/rules/${ruleId}`, {
    method: "PATCH",
    body: input,
  });
}

export async function runJudgmentAlertRule(input: {
  ruleId: string;
  previewOnly?: boolean;
  limit?: number;
}): Promise<{
  rule_id: string;
  preview_only: boolean;
  matched_count: number;
  created_count: number;
  matches: JudgmentAlertAuthority[];
  delivery_status: "in_app_only";
}> {
  return apiRequest(`/api/authorities/alerts/rules/${input.ruleId}/run`, {
    method: "POST",
    body: {
      preview_only: input.previewOnly ?? false,
      limit: input.limit ?? 20,
    },
  });
}

export async function listJudgmentAlerts(input?: {
  includeDismissed?: boolean;
  limit?: number;
}): Promise<{ alerts: JudgmentAlert[] }> {
  const params = new URLSearchParams();
  if (input?.includeDismissed) params.set("include_dismissed", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  const path = params.toString()
    ? `/api/authorities/alerts?${params.toString()}`
    : "/api/authorities/alerts";
  return apiRequest(path);
}

export async function updateJudgmentAlert(input: {
  alertId: string;
  action: "read" | "dismiss";
}): Promise<JudgmentAlert> {
  return apiRequest(`/api/authorities/alerts/${input.alertId}`, {
    method: "PATCH",
    body: { action: input.action },
  });
}

export async function fetchJudgmentAlertDigestPreview(input?: {
  limit?: number;
}): Promise<{
  generated_at: string;
  unread_count: number;
  dismissed_count: number;
  alerts: JudgmentAlert[];
  delivery_status: "in_app_only";
  delivery_note: string;
}> {
  const params = new URLSearchParams();
  if (input?.limit) params.set("limit", String(input.limit));
  const path = params.toString()
    ? `/api/authorities/alerts/digest-preview?${params.toString()}`
    : "/api/authorities/alerts/digest-preview";
  return apiRequest(path);
}

// BUG-030: saved-research history (annotation joined with the
// authority preview the list view needs to render in one round trip).
export type SavedAuthorityAnnotation = {
  id: string;
  authority_document_id: string;
  created_by_membership_id: string | null;
  kind: "note" | "flag" | "tag";
  title: string;
  body: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  authority_court_name: string;
  authority_forum_level: AuthorityForumLevel;
  authority_document_type: AuthorityDocumentType;
  authority_title: string;
  authority_source: string;
  authority_source_reference: string | null;
  authority_source_action: SourceActionContract;
  authority_neutral_citation: string | null;
  authority_case_reference: string | null;
  authority_decision_date: string | null;
  authority_summary: string;
};

export async function fetchSavedAuthorityAnnotations(input?: {
  includeArchived?: boolean;
  limit?: number;
}): Promise<{ annotations: SavedAuthorityAnnotation[] }> {
  const params = new URLSearchParams();
  if (input?.includeArchived) params.set("include_archived", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  const qs = params.toString();
  return apiRequest<{ annotations: SavedAuthorityAnnotation[] }>(
    qs ? `/api/authorities/annotations?${qs}` : "/api/authorities/annotations",
  );
}

// --- Sprint 5 BG-011: contract intelligence + redline ---

export type ContractIntelligenceSummary = {
  contract_id: string;
  inserted: number;
  removed: number;
  provider: string;
  model: string;
};

export const CONTRACT_TYPE_OPTIONS = [
  { value: "agreement", label: "Agreement" },
  { value: "nda", label: "NDA" },
  { value: "addendum", label: "Addendum" },
  { value: "purchase_order", label: "Purchase order" },
  { value: "master_services_agreement", label: "Master services agreement" },
  { value: "statement_of_work", label: "Statement of work" },
  { value: "lease", label: "Lease" },
  { value: "employment", label: "Employment" },
  { value: "settlement", label: "Settlement" },
  { value: "amendment", label: "Amendment" },
  { value: "other", label: "Other" },
] as const;

export const CONTRACT_ATTACHMENT_ROLE_OPTIONS = [
  { value: "primary_contract", label: "Primary contract" },
  { value: "amendment", label: "Amendment" },
  { value: "addendum", label: "Addendum" },
  { value: "annexure", label: "Annexure" },
  { value: "email_approval", label: "Email approval" },
  { value: "board_resolution", label: "Board resolution" },
  { value: "purchase_order", label: "Purchase order" },
  { value: "statement_of_work", label: "Statement of work" },
  { value: "supporting_document", label: "Supporting document" },
  { value: "other", label: "Other" },
] as const;

export type ContractTypeKey = (typeof CONTRACT_TYPE_OPTIONS)[number]["value"];
export type ContractAttachmentRole =
  (typeof CONTRACT_ATTACHMENT_ROLE_OPTIONS)[number]["value"];
export type ContractReviewStatus = "suggested" | "accepted" | "rejected";
export type ContractLegalReferenceSource = "manual" | "ai_suggested" | "imported";

export type ContractLegalReferenceRecord = {
  id: string;
  company_id: string;
  contract_id: string;
  act_name: string;
  section_label: string | null;
  clause_label: string | null;
  authority_id: string | null;
  statute_id: string | null;
  source: ContractLegalReferenceSource;
  confidence: number | null;
  evidence_attachment_id: string | null;
  evidence_attachment_name: string | null;
  evidence_quote: string | null;
  status: ContractReviewStatus;
  created_by_membership_id: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ContractTermSuggestionRecord = {
  id: string;
  company_id: string;
  contract_id: string;
  source_attachment_id: string | null;
  source_attachment_name: string | null;
  suggested_effective_on: string | null;
  suggested_expires_on: string | null;
  suggested_renewal_on: string | null;
  suggested_duration_months: number | null;
  evidence_json: Record<string, unknown>;
  status: ContractReviewStatus;
  created_by_membership_id: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export async function fetchContractWorkspace(contractId: string): Promise<unknown> {
  return apiRequest<unknown>(`/api/contracts/${contractId}/workspace`);
}

export type ContractObligationRecord =
  components["schemas"]["caseops_api__schemas__contracts__ContractObligationRecord"];

export async function createContractObligation(
  contractId: string,
  body: components["schemas"]["ContractObligationCreateRequest"],
): Promise<ContractObligationRecord> {
  return apiRequest<ContractObligationRecord>(
    `/api/contracts/${encodeURIComponent(contractId)}/obligations`,
    { method: "POST", body },
  );
}

export async function createContract(input: {
  title: string;
  contractCode: string;
  contractType: string;
  contractTypeKey?: ContractTypeKey | null;
  contractTypeNotes?: string | null;
  counterpartyName?: string | null;
  status?: "draft" | "under_review" | "negotiation" | "executed" | "expired" | "terminated";
  effectiveOn?: string | null;
  expiresOn?: string | null;
  renewalOn?: string | null;
  jurisdiction?: string | null;
  currency?: string;
  totalValueMinor?: number | null;
  summary?: string | null;
  matterId?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/contracts/", {
    method: "POST",
    body: {
      title: input.title,
      contract_code: input.contractCode,
      contract_type: input.contractType,
      contract_type_key: input.contractTypeKey ?? null,
      contract_type_notes: input.contractTypeNotes ?? null,
      counterparty_name: input.counterpartyName ?? null,
      status: input.status ?? "draft",
      effective_on: input.effectiveOn ?? null,
      expires_on: input.expiresOn ?? null,
      renewal_on: input.renewalOn ?? null,
      jurisdiction: input.jurisdiction ?? null,
      currency: input.currency ?? "INR",
      total_value_minor: input.totalValueMinor ?? null,
      summary: input.summary ?? null,
      linked_matter_id: input.matterId ?? null,
    },
  });
}

export async function uploadContractAttachment(input: {
  contractId: string;
  file: File;
  attachmentRole?: ContractAttachmentRole | null;
  parentAttachmentId?: string | null;
  documentDate?: string | null;
  notes?: string | null;
}): Promise<unknown> {
  const body = new FormData();
  body.append("file", input.file);
  if (input.attachmentRole) body.append("attachment_role", input.attachmentRole);
  if (input.parentAttachmentId) body.append("parent_attachment_id", input.parentAttachmentId);
  if (input.documentDate) body.append("document_date", input.documentDate);
  if (input.notes) body.append("notes", input.notes);
  return apiRequest<unknown>(`/api/contracts/${input.contractId}/attachments`, {
    method: "POST",
    body,
  });
}

export async function updateContractMetadata(input: {
  contractId: string;
  expected_updated_at: string;
  contract_type?: string;
  contract_type_key?: ContractTypeKey | null;
  contract_type_notes?: string | null;
  effective_on?: string | null;
  expires_on?: string | null;
  renewal_on?: string | null;
  auto_renewal?: boolean;
}): Promise<unknown> {
  const { contractId, ...body } = input;
  return apiRequest<unknown>(`/api/contracts/${contractId}/metadata`, {
    method: "PATCH",
    body,
  });
}

export async function createContractLegalReference(input: {
  contractId: string;
  act_name: string;
  section_label?: string | null;
  clause_label?: string | null;
  source?: ContractLegalReferenceSource;
  confidence?: number | null;
  evidence_attachment_id?: string | null;
  evidence_quote?: string | null;
  status?: ContractReviewStatus | null;
}): Promise<ContractLegalReferenceRecord> {
  const { contractId, ...body } = input;
  return apiRequest<ContractLegalReferenceRecord>(
    `/api/contracts/${contractId}/legal-references`,
    { method: "POST", body },
  );
}

export async function updateContractLegalReference(input: {
  contractId: string;
  referenceId: string;
  status?: ContractReviewStatus;
}): Promise<ContractLegalReferenceRecord> {
  const { contractId, referenceId, ...body } = input;
  return apiRequest<ContractLegalReferenceRecord>(
    `/api/contracts/${contractId}/legal-references/${referenceId}`,
    { method: "PATCH", body },
  );
}

export async function createContractTermSuggestion(input: {
  contractId: string;
  source_attachment_id?: string | null;
  suggested_effective_on?: string | null;
  suggested_expires_on?: string | null;
  suggested_renewal_on?: string | null;
  suggested_duration_months?: number | null;
  evidence_json?: Record<string, unknown>;
}): Promise<ContractTermSuggestionRecord> {
  const { contractId, ...body } = input;
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${contractId}/term-suggestions`,
    { method: "POST", body: { ...body, evidence_json: body.evidence_json ?? {} } },
  );
}

export async function updateContractTermSuggestion(input: {
  contractId: string;
  suggestionId: string;
  expected_updated_at: string;
  suggested_effective_on?: string | null;
  suggested_expires_on?: string | null;
  suggested_renewal_on?: string | null;
  suggested_duration_months?: number | null;
}): Promise<ContractTermSuggestionRecord> {
  const { contractId, suggestionId, ...body } = input;
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${contractId}/term-suggestions/${suggestionId}`,
    { method: "PATCH", body },
  );
}

export async function acceptContractTermSuggestion(input: {
  contractId: string;
  suggestionId: string;
  expected_updated_at: string;
}): Promise<ContractTermSuggestionRecord> {
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${input.contractId}/term-suggestions/${input.suggestionId}/accept`,
    { method: "POST", body: { expected_updated_at: input.expected_updated_at } },
  );
}

export async function rejectContractTermSuggestion(input: {
  contractId: string;
  suggestionId: string;
  expected_updated_at?: string;
}): Promise<ContractTermSuggestionRecord> {
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${input.contractId}/term-suggestions/${input.suggestionId}/reject`,
    { method: "POST", body: { expected_updated_at: input.expected_updated_at } },
  );
}

export async function updateContractAttachmentMetadata(input: {
  contractId: string;
  attachmentId: string;
  attachment_role?: ContractAttachmentRole | null;
  parent_attachment_id?: string | null;
  document_date?: string | null;
  notes?: string | null;
}): Promise<unknown> {
  const { contractId, attachmentId, ...body } = input;
  return apiRequest<unknown>(
    `/api/contracts/${contractId}/attachments/${attachmentId}/metadata`,
    { method: "PATCH", body },
  );
}

export async function extractContractClauses(input: {
  contractId: string;
}): Promise<ContractIntelligenceSummary> {
  return apiRequest<ContractIntelligenceSummary>(
    `/api/ai/contracts/${input.contractId}/clauses/extract`,
    { method: "POST", body: {} },
  );
}

export type PartyClauseCategory =
  | "obligation"
  | "indemnity"
  | "payment"
  | "notice"
  | "termination"
  | "liability_cap"
  | "confidentiality"
  | "dispute_resolution";

export type PartyClauseSourceEvidence = {
  attachment_id: string | null;
  locator: string | null;
  snippet: string;
};

export type PartyClauseItem = {
  category: PartyClauseCategory;
  summary: string;
  assigned_party: "first" | "second" | "both";
  source: PartyClauseSourceEvidence;
};

export type PartyClauseAmbiguousItem = {
  category: PartyClauseCategory;
  summary: string;
  ambiguity_reason: string;
  source: PartyClauseSourceEvidence;
};

export type PartyClauseExtractionResult = {
  contract_id: string;
  represented_party: "first" | "second";
  first_party_name: string;
  second_party_name: string;
  represented_items: PartyClauseItem[];
  counterparty_items: PartyClauseItem[];
  ambiguous_items: PartyClauseAmbiguousItem[];
  dropped_source_unverified_count: number;
  provider: string;
  model: string;
};

// ADP-14: tenant-managed contract playbooks + deterministic compare.
export type TenantPlaybookRecord = {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  contract_type_key: string | null;
  jurisdiction: string | null;
  party_perspective: "first" | "second" | null;
  is_archived: boolean;
  rule_count: number;
  active_rule_count: number;
  created_at: string;
  updated_at: string;
};

export type TenantPlaybookCompareStatus =
  | "matched"
  | "missing"
  | "deviation"
  | "needs_review";

export type TenantPlaybookCompareFinding = {
  rule_id: string;
  rule_name: string;
  clause_type: string;
  severity: "low" | "medium" | "high";
  status: TenantPlaybookCompareStatus;
  expected_position: string;
  fallback_text: string | null;
  rationale: string | null;
  source: {
    clause_id: string;
    clause_type: string;
    snippet: string;
  } | null;
  note: string | null;
};

export type TenantPlaybookCompareResult = {
  contract_id: string;
  playbook_id: string;
  playbook_name: string;
  findings: TenantPlaybookCompareFinding[];
  summary: {
    total_rules: number;
    matched: number;
    missing: number;
    deviation: number;
    needs_review: number;
  };
};

export async function listTenantContractPlaybooks(): Promise<
  TenantPlaybookRecord[]
> {
  const result = await apiRequest<{ playbooks: TenantPlaybookRecord[] }>(
    "/api/contracts/tenant-playbooks",
    { method: "GET" },
  );
  return result.playbooks;
}

export async function compareContractAgainstTenantPlaybook(input: {
  contractId: string;
  playbookId: string;
}): Promise<TenantPlaybookCompareResult> {
  return apiRequest<TenantPlaybookCompareResult>(
    `/api/contracts/${input.contractId}/tenant-playbook-compare`,
    {
      method: "POST",
      body: { playbook_id: input.playbookId },
    },
  );
}

export async function extractContractClausesByParty(input: {
  contractId: string;
  firstPartyName: string;
  secondPartyName: string;
  firstPartyAliases: string[];
  secondPartyAliases: string[];
  representedParty: "first" | "second";
}): Promise<PartyClauseExtractionResult> {
  return apiRequest<PartyClauseExtractionResult>(
    `/api/ai/contracts/${input.contractId}/clauses/extract-by-party`,
    {
      method: "POST",
      body: {
        first_party_name: input.firstPartyName,
        second_party_name: input.secondPartyName,
        first_party_aliases: input.firstPartyAliases,
        second_party_aliases: input.secondPartyAliases,
        represented_party: input.representedParty,
      },
    },
  );
}

export async function extractContractObligations(input: {
  contractId: string;
}): Promise<ContractIntelligenceSummary> {
  return apiRequest<ContractIntelligenceSummary>(
    `/api/ai/contracts/${input.contractId}/obligations/extract`,
    { method: "POST", body: {} },
  );
}

export async function installDefaultPlaybook(input: {
  contractId: string;
}): Promise<{ contract_id: string; installed: number }> {
  return apiRequest(
    `/api/ai/contracts/${input.contractId}/playbook/install-default`,
    { method: "POST", body: {} },
  );
}

export type PlaybookFinding = {
  rule_id: string;
  rule_name: string;
  clause_type: string;
  severity: "low" | "medium" | "high";
  status: "matched" | "missing" | "deviation";
  found_clause_id: string | null;
  summary: string;
};

export async function comparePlaybook(input: {
  contractId: string;
}): Promise<{
  contract_id: string;
  findings: PlaybookFinding[];
  provider: string;
  model: string;
}> {
  return apiRequest(
    `/api/ai/contracts/${input.contractId}/playbook/compare`,
    { method: "POST", body: {} },
  );
}

export type ContractRedlineChange = {
  index: number;
  kind: "insertion" | "deletion" | "move_from" | "move_to" | "formatting";
  author: string | null;
  timestamp: string | null;
  text: string;
  paragraph_index: number;
  context_before: string;
  context_after: string;
};

export async function fetchContractAttachmentRedline(input: {
  contractId: string;
  attachmentId: string;
}): Promise<{
  attachment_id: string;
  attachment_name: string;
  paragraph_count: number;
  insertion_count: number;
  deletion_count: number;
  move_count: number;
  uninterpreted_revision_count: number;
  author_counts: Record<string, number>;
  changes: ContractRedlineChange[];
}> {
  return apiRequest(
    `/api/contracts/${input.contractId}/attachments/${input.attachmentId}/redline`,
  );
}

// --- Sprint R3 — drafting templates (stepper) ---
// Backend: GET /api/drafting/templates, GET /templates/{type},
// GET /templates/{type}/suggestions, POST /drafting/preview.
// Shapes mirror schemas.drafting_templates.DraftTemplateSchema +
// services.drafting_suggestions.TemplateSuggestions +
// services.drafting_preview.DraftPreview.

// Mirrors the backend ``DraftTemplateType`` enum. Kept in sync with
// the canonical ``template_type`` union in ``openapi-types.ts``; if a
// template is added on the backend, both this hand-written union AND
// the regenerated openapi-types must be updated. Round-5 (2026-05-03)
// refresh: Round-1 added 11 SC and escalation templates; the union
// was still listing only 9 of the pre-Round-1 set, so the SC slugs
// were typed as ``never`` outside the generated openapi-types file.
export type DraftTemplateType =
  // Original 20 (pre-Round-1).
  | "bail"
  | "anticipatory_bail"
  | "divorce_petition"
  | "property_dispute_notice"
  | "cheque_bounce_notice"
  | "affidavit"
  | "criminal_complaint"
  | "civil_suit"
  // BAAD-001 (Sprint P5, 2026-04-25). Bench-aware appeal drafting.
  | "appeal_memorandum"
  | "writ_petition"
  | "quashing_petition"
  | "written_statement"
  | "reply_counter_affidavit"
  | "dv_quashing_petition"
  | "arbitration_section_9"
  | "caveat_petition"
  | "vakalatnama"
  | "amendment_of_pleadings"
  | "compromise_petition"
  | "probate_petition"
  // PR #7 / Round-1 (2026-05-03) — SC + escalation drafting templates.
  | "special_leave_petition"
  | "supreme_court_appeal"
  | "review_petition"
  | "curative_petition"
  | "transfer_petition"
  | "contempt_petition"
  | "interim_relief_application"
  | "condonation_of_delay"
  | "exemption_application"
  | "synopsis_list_of_dates"
  | "filing_index_checklist"
  | "conveyancing_deed"
  | "injunction_breach_application"
  | "indigent_person_application"
  | "execution_application"
  | "restitution_conjugal_rights"
  | "judicial_separation_petition"
  | "mutual_consent_divorce"
  | "letters_of_administration"
  | "succession_certificate"
  | "cheque_bounce_complaint"
  | "maintenance_application"
  | "consumer_complaint"
  | "domestic_violence_complaint"
  | "government_suit_notice"
  | "legal_notice_reply";

export type DraftingFieldKind =
  | "string"
  | "text"
  | "date"
  | "number"
  | "boolean"
  | "enum";

export type DraftingFieldSpec = {
  name: string;
  label: string;
  kind: DraftingFieldKind;
  required: boolean;
  placeholder: string | null;
  help_text: string | null;
  example: string | null;
  enum_options: string[] | null;
  step_group: string;
};

export type DraftTemplateSummary = {
  template_type: DraftTemplateType;
  display_name: string;
  summary: string;
  statutory_basis: string[];
  focus: string;
};

export type DraftTemplateSchema = {
  template_type: DraftTemplateType;
  display_name: string;
  summary: string;
  statutory_basis: string[];
  step_groups: string[];
  fields: DraftingFieldSpec[];
  // Pydantic model_json_schema() — we only read `.properties[name].type`
  // to refine enum-vs-string when the FieldSpec kind is ambiguous.
  facts_model_json_schema: Record<string, unknown>;
};

export type FieldSuggestions = {
  field_name: string;
  label: string;
  options: string[];
};

export type TemplateSuggestions = {
  template_type: DraftTemplateType;
  fields: FieldSuggestions[];
};

export type DraftPreview = {
  template_type: DraftTemplateType;
  preview_text: string;
  step_group: string | null;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
};

export async function listDraftingTemplates(): Promise<DraftTemplateSummary[]> {
  const data = await apiRequest<{ templates: DraftTemplateSummary[] }>(
    "/api/drafting/templates",
  );
  return data.templates;
}

// Format-to-forum recommender (PRD §16.3, 2026-04-26).
export type TemplateRecommendation = {
  template_type: DraftTemplateType;
  relevance: "primary" | "secondary";
  reason: string;
};

export type TemplateRecommendationsResponse = {
  forum_level: string;
  practice_area: string | null;
  recommendations: TemplateRecommendation[];
};

export async function fetchTemplateRecommendations(args: {
  forum_level: string;
  practice_area?: string | null;
}): Promise<TemplateRecommendationsResponse> {
  const params = new URLSearchParams({ forum_level: args.forum_level });
  if (args.practice_area) {
    params.set("practice_area", args.practice_area);
  }
  return apiRequest<TemplateRecommendationsResponse>(
    `/api/drafting/templates/recommend?${params.toString()}`,
  );
}

export async function fetchDraftingTemplate(
  templateType: string,
): Promise<DraftTemplateSchema> {
  return apiRequest<DraftTemplateSchema>(
    `/api/drafting/templates/${templateType}`,
  );
}

export async function fetchDraftingSuggestions(
  templateType: string,
): Promise<TemplateSuggestions> {
  return apiRequest<TemplateSuggestions>(
    `/api/drafting/templates/${templateType}/suggestions`,
  );
}

export async function previewDraft(input: {
  template_type: DraftTemplateType;
  facts: Record<string, unknown>;
  step_group?: string | null;
}): Promise<DraftPreview> {
  return apiRequest<DraftPreview>("/api/drafting/preview", {
    method: "POST",
    body: {
      template_type: input.template_type,
      facts: input.facts,
      step_group: input.step_group ?? null,
    },
  });
}

export async function createMatter(input: {
  title: string;
  matter_code: string;
  practice_area?: string;
  forum_level?: string;
  court_id?: string | null;
  client_name?: string;
  /** An existing active client to link as the primary client. */
  client_id?: string;
  opposing_party?: string;
  case_number?: string;
  temporary_e_case_number?: string;
  cnr_number?: string;
  description?: string;
  court_name?: string;
  court_forum_number?: string | null;
  forum_catalog_entry_id?: string | null;
  forum_state?: string | null;
  forum_district?: string | null;
  forum_city?: string | null;
  forum_consumer_level?: string | null;
  judge_name?: string;
  next_hearing_on?: string | null;
  claim_amount_minor?: number | null;
  claim_currency?: string;
  claim_amount_notes?: string | null;
  status?: "intake" | "active" | "on_hold";
}): Promise<Matter> {
  const data = await apiRequest<unknown>("/api/matters/", {
    method: "POST",
    body: input,
  });
  return matter.parse(data);
}

export async function updateMatter(input: {
  matterId: string;
  expected_updated_at: string;
  title?: string;
  matter_code?: string;
  client_name?: string | null;
  opposing_party?: string | null;
  case_number?: string | null;
  temporary_e_case_number?: string | null;
  cnr_number?: string | null;
  practice_area?: string;
  forum_level?: string | null;
  court_id?: string | null;
  court_name?: string | null;
  court_forum_number?: string | null;
  forum_catalog_entry_id?: string | null;
  forum_state?: string | null;
  forum_district?: string | null;
  forum_city?: string | null;
  forum_consumer_level?: string | null;
  judge_name?: string | null;
  description?: string | null;
  next_hearing_on?: string | null;
  claim_amount_minor?: number | null;
  claim_currency?: string | null;
  claim_amount_notes?: string | null;
  /** Null clears it; omitted leaves it unchanged. */
  responsible_lawyer_membership_id?: string | null;
  status?: "intake" | "active" | "on_hold";
}): Promise<Matter> {
  const { matterId, ...body } = input;
  const data = await apiRequest<unknown>(`/api/matters/${matterId}`, {
    method: "PATCH",
    body,
  });
  return matter.parse(data);
}

/**
 * Terminal matter lifecycle changes intentionally use a separate endpoint.
 * A generic metadata edit must never be able to dispose or reopen a matter.
 * Both the observed status and timestamp are submitted so a stale browser tab
 * cannot overwrite a more recent lifecycle decision.
 */
export async function transitionMatterStatus(input: {
  matterId: string;
  to_status: "disposed" | "intake";
  expected_from_status: "intake" | "active" | "on_hold" | "disposed";
  expected_updated_at: string;
  reason: string;
}): Promise<Matter> {
  const { matterId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/lifecycle/status`,
    { method: "PATCH", body },
  );
  return matter.parse(data);
}

export async function fetchMatterCompliance(
  matterId: string,
): Promise<MatterComplianceListResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/compliance`,
  );
  return matterComplianceListResponse.parse(data);
}

export async function updateMatterComplianceItem(input: {
  matterId: string;
  itemId: string;
  action: "confirm" | "reject" | "waive" | "complete";
  description?: string | null;
  responsible_party?: string | null;
  due_on?: string | null;
  timeline_text?: string | null;
  filing_requirement?: string | null;
  court_direction?: string | null;
  next_action?: string | null;
  reason?: string | null;
}): Promise<MatterComplianceListResponse> {
  const { matterId, itemId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/compliance/${itemId}`,
    { method: "PATCH", body },
  );
  return matterComplianceListResponse.parse(data);
}

export async function retryMatterOrderCompliance(input: {
  matterId: string;
  orderId: string;
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/matters/${input.matterId}/court-orders/${input.orderId}/compliance/retry`,
    { method: "POST", body: {} },
  );
}

export async function fetchNextHearingHistory(
  matterId: string,
): Promise<NextHearingHistoryResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/next-hearing/history`,
  );
  return nextHearingHistoryResponse.parse(data);
}

export async function decideNextHearingSuggestion(input: {
  matterId: string;
  suggestionId: string;
  action: "accept" | "reject";
}): Promise<NextHearingHistoryResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/next-hearing/suggestions/${input.suggestionId}`,
    { method: "POST", body: { action: input.action } },
  );
  return nextHearingHistoryResponse.parse(data);
}

export async function fetchMatterBillingProfiles(): Promise<MatterBillingProfileListResponse> {
  const data = await apiRequest<unknown>("/api/admin/matter-billing");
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
): Promise<InvoiceNumberPreviewResponse> {
  const suffix = profileId ? `?profile_id=${encodeURIComponent(profileId)}` : "";
  const data = await apiRequest<unknown>(
    `/api/admin/matter-billing/invoice-number-preview${suffix}`,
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

export type CauseListPreviewInput = {
  date?: string | null;
  date_from?: string | null;
  date_to?: string | null;
  court?: string | null;
  forum_category?: string | null;
  forum_state?: string | null;
  forum_catalog_entry_id?: string | null;
  court_id?: string | null;
  lawyer_membership_id?: string | null;
  practice_area?: string | null;
  matter_status?: string | null;
  include_disposed?: boolean;
  source?: "hearings" | "cause_list_entries" | "both";
  sort?: "hearing_date" | "court" | "lawyer" | "serial";
  overrides?: CauseListRowOverride[];
};

/** BUG-004 / BUG-002: an edit that applies to one generated cause list, never the Matter. */
export type CauseListRowOverride = {
  source: "hearings" | "cause_list_entries";
  source_ref: string;
  court_item?: string | null;
  court_number?: string | null;
  item_number?: string | null;
  lawyers_appearing?: string | null;
};

export async function previewCauseList(
  input: CauseListPreviewInput,
): Promise<CauseListPreviewResponse> {
  const data = await apiRequest<unknown>("/api/cause-lists/preview", {
    method: "POST",
    body: input,
  });
  return causeListPreviewResponse.parse(data);
}

export async function downloadCauseListPdf(input: CauseListPreviewInput): Promise<void> {
  await downloadApiFileWithPost("/api/cause-lists/download", input, "cause-list.pdf");
}

async function downloadApiFileWithPost(
  path: string,
  body: unknown,
  fallbackName: string,
): Promise<void> {
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const response = await fetchBlobWithTimeout(url, {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/json",
      ...getCsrfHeaders(),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = `Download failed (${response.status}).`;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(await response.blob.text());
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof (parsed as Record<string, unknown>).detail === "string"
      ) {
        detail = (parsed as Record<string, string>).detail;
      }
    } catch {
      /* ignore non-JSON download errors */
    }
    throw new ApiError(response.status, detail, parsed, null);
  }
  saveDownloadedBlob(response.blob, response.headers, fallbackName);
}


// --------------------------------------------------------------
// Clients module (MOD-TS-009 / Sprint S1)
// --------------------------------------------------------------

export type ClientType = "individual" | "corporate" | "government" | "nonprofit";
export type ClientKycStatus =
  | "not_required"
  | "required"
  | "requested"
  | "submitted"
  | "under_review"
  | "verified"
  | "rejected"
  | "expired";

export type ClientMatterLink = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  role: string | null;
  is_primary: boolean;
  status: string;
};

export type ClientRecord = {
  id: string;
  company_id: string;
  name: string;
  client_type: ClientType;
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  // Strict Ledger #4 (BUG-022): full street address. Hari's bug
  // treated "address" as one field — the model breaks it down so
  // every typed piece round-trips and renders on the detail page.
  address_line_1: string | null;
  address_line_2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  pan: string | null;
  gstin: string | null;
  internal_notes: string | null;
  kyc_status: ClientKycStatus;
  // Phase B M11 slice 3 — KYC audit trail.
  kyc_submitted_at: string | null;
  kyc_verified_at: string | null;
  kyc_verified_by_membership_id: string | null;
  kyc_rejection_reason: string | null;
  kyc_documents: {
    name: string;
    document_type?: string | null;
    status: string;
    note: string | null;
    attachment_id?: string | null;
    expires_on?: string | null;
  }[];
  is_active: boolean;
  active_matters_count: number;
  total_matters_count: number;
  matters: ClientMatterLink[];
  created_at: string;
  updated_at: string;
};

export type ClientListResponse = {
  clients: ClientRecord[];
  next_cursor: string | null;
};

export type ClientCreateInput = {
  name: string;
  client_type: ClientType;
  primary_contact_name?: string | null;
  primary_contact_email?: string | null;
  primary_contact_phone?: string | null;
  address_line_1?: string | null;
  address_line_2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  pan?: string | null;
  gstin?: string | null;
  internal_notes?: string | null;
  kyc_status?: ClientKycStatus;
};

export type ClientUpdateInput = Partial<ClientCreateInput> & {
  is_active?: boolean;
};

export type ClientListParams = {
  q?: string;
  limit?: number;
  signal?: AbortSignal;
};

export async function listClients(
  options?: ClientListParams,
): Promise<ClientListResponse> {
  const qs = new URLSearchParams();
  if (options?.q) qs.set("q", options.q);
  if (options?.limit !== undefined) qs.set("limit", String(options.limit));
  const path = qs.toString() ? `/api/clients/?${qs.toString()}` : "/api/clients/";
  return options?.signal
    ? apiRequest<ClientListResponse>(path, { signal: options.signal })
    : apiRequest<ClientListResponse>(path);
}

export async function fetchClient(clientId: string): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}`);
}

export async function createClient(
  input: ClientCreateInput,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>("/api/clients/", {
    method: "POST",
    body: input,
  });
}

export async function updateClient(
  clientId: string,
  patch: ClientUpdateInput,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}`, {
    method: "PATCH",
    body: patch,
  });
}

export async function archiveClient(
  clientId: string,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}`, {
    method: "DELETE",
  });
}

// Phase B / BUG-025 — restore an archived client.
export async function unarchiveClient(
  clientId: string,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}/unarchive`, {
    method: "POST",
  });
}

export type MatterClientAssignRecord = {
  id: string;
  matter_id: string;
  client_id: string;
  role: string | null;
  is_primary: boolean;
  created_at: string;
  /** Matter.client_name after the write: a primary link copies the client's name. */
  matter_client_name?: string | null;
};

/**
 * Link (or re-link) a client to a Matter.
 *
 * Omitted fields are not sent: the API then keeps an existing link's role
 * and primary flag, and makes a new link primary only when the Matter has
 * no primary client yet. `isPrimary: true` demotes the current primary.
 */
export async function assignClientToMatter(input: {
  matterId: string;
  clientId: string;
  role?: string | null;
  isPrimary?: boolean;
}): Promise<MatterClientAssignRecord> {
  const body: Record<string, unknown> = { client_id: input.clientId };
  if (input.role !== undefined) body.role = input.role;
  if (input.isPrimary !== undefined) body.is_primary = input.isPrimary;
  return apiRequest<MatterClientAssignRecord>(
    `/api/matters/${input.matterId}/clients`,
    { method: "POST", body },
  );
}

export async function unassignClientFromMatter(input: {
  matterId: string;
  clientId: string;
}): Promise<void> {
  await apiRequest<void>(
    `/api/matters/${input.matterId}/clients/${input.clientId}`,
    { method: "DELETE" },
  );
}

export type MatterClientVerificationRecord = {
  client_id: string;
  client_name: string;
  client_type: ClientType;
  /** False once the client is archived; it stays linked but cannot be re-linked. */
  client_is_active: boolean;
  role: string | null;
  is_primary: boolean;
  /** The client record's primary contact, shown on the matter's Clients card. */
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  city: string | null;
  status: ClientKycStatus;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewer_membership_id: string | null;
  rejection_reason: string | null;
  documents: ClientRecord["kyc_documents"];
};

export type MatterClientVerificationListResponse = {
  matter_id: string;
  clients: MatterClientVerificationRecord[];
};

export async function fetchMatterClientVerification(
  matterId: string,
): Promise<MatterClientVerificationListResponse> {
  return apiRequest<MatterClientVerificationListResponse>(
    `/api/matters/${matterId}/client-verification`,
  );
}

// Phase B / J08 / M08 — unified calendar feed across hearings,
// tasks, and matter_deadlines.
export async function fetchCalendarEvents(input: {
  from: string; // ISO yyyy-mm-dd
  to: string;   // ISO yyyy-mm-dd
  kinds?: CalendarEventKind[];
}): Promise<CalendarEventListResponse> {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  for (const k of input.kinds ?? []) params.append("kinds", k);
  const data = await apiRequest<unknown>(
    `/api/calendar/events?${params.toString()}`,
  );
  return calendarEventListResponse.parse(data);
}

/** Per-day open-item counts for up to one year (the Year view). */
export async function fetchCalendarSummary(input: {
  from: string; // ISO yyyy-mm-dd
  to: string;   // ISO yyyy-mm-dd
}): Promise<CalendarSummaryResponse> {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  const data = await apiRequest<unknown>(
    `/api/calendar/summary?${params.toString()}`,
  );
  return calendarSummaryResponse.parse(data);
}

// Phase B / J12 / M11 — communications log endpoints.
export async function listCalendarConnections(): Promise<CalendarConnectionListResponse> {
  const data = await apiRequest<unknown>("/api/calendar/connections");
  return calendarConnectionListResponse.parse(data);
}

export async function startOutlookCalendarConnection(): Promise<{
  provider: "outlook";
  provider_available: boolean;
  auth_url?: string | null;
  unavailable_reason?: string | null;
}> {
  const data = await apiRequest<unknown>(
    "/api/calendar/connections/outlook/start",
    { method: "POST", body: {} },
  );
  const parsed = calendarConnectionStartResponse.parse(data);
  if (parsed.provider !== "outlook") {
    throw new Error("Unexpected calendar provider returned for Outlook OAuth.");
  }
  return { ...parsed, provider: "outlook" };
}

export async function startGoogleCalendarConnection(): Promise<{
  provider: "google_calendar";
  provider_available: boolean;
  auth_url?: string | null;
  unavailable_reason?: string | null;
}> {
  const data = await apiRequest<unknown>(
    "/api/calendar/connections/google-calendar/start",
    { method: "POST", body: {} },
  );
  const parsed = calendarConnectionStartResponse.parse(data);
  if (parsed.provider !== "google_calendar") {
    throw new Error("Unexpected calendar provider returned for Google OAuth.");
  }
  return { ...parsed, provider: "google_calendar" };
}

export async function revokeCalendarConnection(
  connectionId: string,
): Promise<CalendarConnectionRecord> {
  const data = await apiRequest<unknown>(
    `/api/calendar/connections/${connectionId}`,
    { method: "DELETE" },
  );
  return calendarConnectionRecord.parse(data);
}

export async function syncHearingToOutlook(
  hearingId: string,
): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/hearings/${hearingId}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function syncHearingToGoogleCalendar(
  hearingId: string,
): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/google-calendar/hearings/${hearingId}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function fetchGmailMailboxStatus(): Promise<MailboxStatusResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/status");
  return mailboxStatusResponse.parse(data);
}

export async function startGmailMailboxConnection(): Promise<MailboxConnectionStartResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/start", {
    method: "POST",
    body: {},
  });
  return mailboxConnectionStartResponse.parse(data);
}

export async function revokeGmailMailboxConnection(
  connectionId: string,
): Promise<MailboxConnectionRecord> {
  const data = await apiRequest<unknown>(
    `/api/mailbox/connections/${connectionId}`,
    { method: "DELETE" },
  );
  return mailboxConnectionRecord.parse(data);
}

export async function importRecentGmailMessages(input?: {
  limit?: number;
}): Promise<MailboxImportResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/import", {
    method: "POST",
    body: { limit: input?.limit ?? 25 },
  });
  return mailboxImportResponse.parse(data);
}

export async function fetchMailboxImports(input?: {
  provider?: "gmail" | "outlook_mail";
  matterId?: string | null;
  status?: string | null;
  q?: string | null;
  limit?: number;
}): Promise<MailboxImportResponse> {
  const qs = new URLSearchParams();
  if (input?.provider) qs.set("provider", input.provider);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  if (input?.q) qs.set("q", input.q);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiRequest<unknown>(`/api/mailbox/imports?${qs.toString()}`);
  return mailboxImportResponse.parse(data);
}

export async function reviewMailboxImport(input: {
  importId: string;
  action:
    | "link_metadata"
    | "create_note"
    | "create_task"
    | "request_content_import"
    | "ignore";
  matterId?: string | null;
  noteBody?: string | null;
  taskTitle?: string | null;
  taskDescription?: string | null;
}): Promise<MailboxMessageReviewResponse> {
  const data = await apiRequest<unknown>(
    `/api/mailbox/imports/${input.importId}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        matter_id: input.matterId ?? null,
        note_body: input.noteBody ?? null,
        task_title: input.taskTitle ?? null,
        task_description: input.taskDescription ?? null,
      },
    },
  );
  return mailboxMessageReviewResponse.parse(data);
}

export async function startGmailWatch(): Promise<MailboxWatchResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/watch", {
    method: "POST",
    body: {},
  });
  return mailboxWatchResponse.parse(data);
}

export async function fetchGoogleDriveStatus(): Promise<GoogleDriveStatusResponse> {
  const data = await apiRequest<unknown>("/api/drive/google/status");
  return googleDriveStatusResponse.parse(data);
}

export async function startGoogleDriveConnection(): Promise<GoogleDriveConnectionStartResponse> {
  const data = await apiRequest<unknown>("/api/drive/google/start", {
    method: "POST",
    body: {},
  });
  return googleDriveConnectionStartResponse.parse(data);
}

export async function revokeGoogleDriveConnection(
  connectionId: string,
): Promise<GoogleDriveConnectionRecord> {
  const data = await apiRequest<unknown>(
    `/api/drive/connections/${connectionId}`,
    { method: "DELETE" },
  );
  return googleDriveConnectionRecord.parse(data);
}

export async function listGoogleDriveFiles(input?: {
  limit?: number;
}): Promise<GoogleDriveFileListResponse> {
  const qs = new URLSearchParams();
  qs.set("limit", String(input?.limit ?? 10));
  const data = await apiRequest<unknown>(
    `/api/drive/google/files?${qs.toString()}`,
  );
  return googleDriveFileListResponse.parse(data);
}

export async function fetchGoogleDriveControls(): Promise<DriveSyncControlRecord> {
  const data = await apiRequest<unknown>("/api/drive/google/controls");
  return driveSyncControlRecord.parse(data);
}

export async function updateGoogleDriveControls(input: {
  allowedFolders?: string[];
  blockedFolders?: string[];
  maxFileSizeBytes?: number;
  allowedMimeTypes?: string[];
  mode?: "auto_suggest" | "review_import";
  autoImportEnabled?: boolean;
}): Promise<DriveSyncControlRecord> {
  const data = await apiRequest<unknown>("/api/drive/google/controls", {
    method: "PATCH",
    body: {
      allowed_folders: input.allowedFolders,
      blocked_folders: input.blockedFolders,
      max_file_size_bytes: input.maxFileSizeBytes,
      allowed_mime_types: input.allowedMimeTypes,
      mode: input.mode,
      auto_import_enabled: input.autoImportEnabled,
    },
  });
  return driveSyncControlRecord.parse(data);
}

export async function syncGoogleDriveCandidates(input?: {
  limit?: number;
}): Promise<DriveCandidateSyncResponse> {
  const data = await apiRequest<unknown>("/api/drive/google/candidates/sync", {
    method: "POST",
    body: { limit: input?.limit ?? 25 },
  });
  return driveCandidateSyncResponse.parse(data);
}

export async function fetchDriveCandidates(input?: {
  provider?: "google_drive" | "onedrive_sharepoint";
  matterId?: string | null;
  status?: string | null;
  q?: string | null;
  limit?: number;
}): Promise<DriveCandidateListResponse> {
  const qs = new URLSearchParams();
  if (input?.provider) qs.set("provider", input.provider);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  if (input?.q) qs.set("q", input.q);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiRequest<unknown>(`/api/drive/candidates?${qs.toString()}`);
  return driveCandidateListResponse.parse(data);
}

export async function reviewDriveCandidate(input: {
  candidateId: string;
  action: "link_metadata" | "import_file" | "ignore" | "retry";
  matterId?: string | null;
}): Promise<DriveCandidateSyncResponse["candidates"][number]> {
  const data = await apiRequest<unknown>(
    `/api/drive/candidates/${input.candidateId}`,
    {
      method: "PATCH",
      body: { action: input.action, matter_id: input.matterId ?? null },
    },
  );
  return driveCandidateSyncResponse.shape.candidates.element.parse(
    (data as { candidate?: unknown }).candidate,
  );
}

export async function fetchCalendarSyncStatus(): Promise<CalendarSyncStatusResponse> {
  const data = await apiRequest<unknown>("/api/calendar/sync-status");
  return calendarSyncStatusResponse.parse(data);
}

export async function fetchCalendarProviderEventCandidates(input?: {
  provider?: "outlook" | "google_calendar";
  matterId?: string | null;
  status?: string | null;
  limit?: number;
}): Promise<CalendarProviderEventCandidateListResponse> {
  const qs = new URLSearchParams();
  if (input?.provider) qs.set("provider", input.provider);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiRequest<unknown>(
    `/api/calendar/provider-event-candidates?${qs.toString()}`,
  );
  return calendarProviderEventCandidateListResponse.parse(data);
}

export async function reviewCalendarProviderEventCandidate(input: {
  candidateId: string;
  action: "accept" | "reject" | "ignore";
  matterId?: string | null;
  forceOverwriteLocked?: boolean;
}): Promise<CalendarProviderEventCandidateRecord> {
  const data = await apiRequest<unknown>(
    `/api/calendar/provider-event-candidates/${input.candidateId}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        matter_id: input.matterId ?? null,
        force_overwrite_locked: input.forceOverwriteLocked ?? false,
      },
    },
  );
  return calendarProviderEventCandidateRecord.parse(
    (data as { candidate?: unknown }).candidate,
  );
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

export async function fetchOutlookTenantConfiguration(): Promise<OutlookTenantConfigurationResponse> {
  const data = await apiRequest<unknown>("/api/admin/outlook-configuration");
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

export async function fetchGoogleWorkspaceTenantConfiguration(): Promise<GoogleWorkspaceTenantConfigurationResponse> {
  const data = await apiRequest<unknown>("/api/admin/google-workspace-configuration");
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

export async function fetchMicrosoft365TenantConfiguration(): Promise<Microsoft365TenantConfigurationResponse> {
  const data = await apiRequest<unknown>("/api/admin/microsoft365-configuration");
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
}): Promise<ProviderOperationListResponse> {
  const qs = new URLSearchParams();
  if (input?.includeResolved) qs.set("include_resolved", "true");
  if (typeof input?.limit === "number") qs.set("limit", String(input.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const data = await apiRequest<unknown>(
    `/api/admin/provider-operations/jobs${suffix}`,
  );
  return providerOperationListResponse.parse(data);
}

export async function fetchTenantDataGovernanceIntegrity(): Promise<TenantDataGovernanceIntegrityReport> {
  const data = await apiRequest<unknown>("/api/admin/data-governance/integrity");
  return tenantDataGovernanceIntegrityReport.parse(data);
}

export async function fetchTenantLegalHoldSummary(): Promise<TenantLegalHoldSummary> {
  const data = await apiRequest<unknown>("/api/admin/data-governance/holds/summary");
  return tenantLegalHoldSummary.parse(data);
}

export async function listTenantDataOperationDryRuns(
  limit = 20,
): Promise<TenantDataOperationDryRunListResponse> {
  const data = await apiRequest<unknown>(
    `/api/admin/data-governance/operations/dry-runs?limit=${encodeURIComponent(String(limit))}`,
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

export async function fetchTenantDataClassCatalog(): Promise<TenantDataClassCatalogResponse> {
  const data = await apiRequest<unknown>("/api/admin/data-governance/data-classes");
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
): Promise<TenantDataOperationDryRunRecord> {
  const data = await apiRequest<unknown>(
    `/api/admin/data-governance/operations/dry-runs/${encodeURIComponent(operationId)}`,
  );
  return tenantDataOperationDryRunRecord.parse(data);
}

export async function fetchProviderReadiness(): Promise<ProviderReadinessListResponse> {
  const data = await apiRequest<unknown>("/api/admin/provider-operations/readiness");
  return providerReadinessListResponse.parse(data);
}

export async function fetchTenantIntegrations(): Promise<TenantConnectorRegistryResponse> {
  const data = await apiRequest<unknown>("/api/admin/integrations");
  return tenantConnectorRegistryResponse.parse(data);
}

export async function fetchTenantConnectorHealth(): Promise<ConnectorHealthListResponse> {
  const data = await apiRequest<unknown>("/api/admin/integrations/health");
  return connectorHealthListResponse.parse(data);
}

export async function checkTenantConnectorHealth(): Promise<ConnectorHealthListResponse> {
  const data = await apiRequest<unknown>("/api/admin/integrations/health/check", {
    method: "POST",
    body: {},
  });
  return connectorHealthListResponse.parse(data);
}

export async function fetchInboundEmailAliases(): Promise<InboundEmailAliasListResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/inbound-aliases");
  return inboundEmailAliasListResponse.parse(data);
}

export async function createInboundEmailAlias(input?: {
  matterId?: string | null;
  status?: "enabled" | "disabled";
  allowedSenders?: string[];
  allowedDomains?: string[];
  retentionDays?: number;
}): Promise<InboundEmailAliasRecord> {
  const data = await apiRequest<unknown>("/api/mailbox/inbound-aliases", {
    method: "POST",
    body: {
      matter_id: input?.matterId ?? null,
      status: input?.status ?? "disabled",
      allowed_senders: input?.allowedSenders ?? [],
      allowed_domains: input?.allowedDomains ?? [],
      retention_days: input?.retentionDays ?? 30,
    },
  });
  return inboundEmailAliasRecord.parse(data);
}

export async function updateInboundEmailAlias(input: {
  aliasId: string;
  status?: "enabled" | "disabled";
  allowedSenders?: string[];
  allowedDomains?: string[];
  retentionDays?: number;
}): Promise<InboundEmailAliasRecord> {
  const data = await apiRequest<unknown>(
    `/api/mailbox/inbound-aliases/${input.aliasId}`,
    {
      method: "PATCH",
      body: {
        status: input.status,
        allowed_senders: input.allowedSenders,
        allowed_domains: input.allowedDomains,
        retention_days: input.retentionDays,
      },
    },
  );
  return inboundEmailAliasRecord.parse(data);
}

export async function fetchInboundEmailEvents(input?: {
  status?: string | null;
  matterId?: string | null;
  limit?: number;
}): Promise<InboundEmailEventListResponse> {
  const qs = new URLSearchParams();
  if (input?.status) qs.set("status", input.status);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiRequest<unknown>(`/api/mailbox/inbound-events?${qs.toString()}`);
  return inboundEmailEventListResponse.parse(data);
}

export async function fetchNotificationPreferences(): Promise<NotificationPreferenceResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences");
  return notificationPreferenceResponse.parse(data);
}

export async function updateUserNotificationPreferences(input: {
  channels?: Record<string, boolean>;
  eventCategories?: Record<string, boolean>;
  digestFrequency?: "immediate" | "daily" | "weekly" | "disabled";
  optOutCategories?: string[];
}): Promise<NotificationPreferenceResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences", {
    method: "PATCH",
    body: {
      channels: input.channels,
      event_categories: input.eventCategories,
      digest_frequency: input.digestFrequency,
      opt_out_categories: input.optOutCategories,
    },
  });
  return notificationPreferenceResponse.parse(data);
}

export async function fetchTenantNotificationPreferences(): Promise<NotificationPreferenceResponse> {
  const data = await apiRequest<unknown>("/api/admin/notification-preferences");
  return notificationPreferenceResponse.parse(data);
}

export async function updateTenantNotificationPreferences(input: {
  channels?: Record<string, boolean>;
  eventCategories?: Record<string, boolean>;
  digestFrequency?: "immediate" | "daily" | "weekly" | "disabled";
}): Promise<NotificationPreferenceResponse> {
  const data = await apiRequest<unknown>("/api/admin/notification-preferences", {
    method: "PATCH",
    body: {
      channels: input.channels,
      event_categories: input.eventCategories,
      digest_frequency: input.digestFrequency,
    },
  });
  return notificationPreferenceResponse.parse(data);
}

export async function fetchPhoneContact(): Promise<PhoneContactStatusResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences/phone");
  return phoneContactStatusResponse.parse(data);
}

export async function startPhoneVerification(input: {
  phoneNumber: string;
  channel: PhoneChannel;
}): Promise<PhoneContactStatusResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences/phone/verification", {
    method: "POST",
    body: { phone_number: input.phoneNumber, channel: input.channel },
  });
  return phoneContactStatusResponse.parse(data);
}

export async function confirmPhoneVerification(
  code: string,
): Promise<PhoneContactStatusResponse> {
  const data = await apiRequest<unknown>(
    "/api/notification-preferences/phone/verification/confirm",
    { method: "POST", body: { code } },
  );
  return phoneContactStatusResponse.parse(data);
}

export async function setPhoneConsent(input: {
  channel: PhoneChannel;
  optedIn: boolean;
  consentTextVersion?: string;
}): Promise<PhoneContactStatusResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences/phone/consent", {
    method: "POST",
    body: {
      channel: input.channel,
      opted_in: input.optedIn,
      consent_text_version: input.optedIn ? input.consentTextVersion : undefined,
    },
  });
  return phoneContactStatusResponse.parse(data);
}

export async function removePhoneContact(): Promise<PhoneContactStatusResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences/phone", {
    method: "DELETE",
  });
  return phoneContactStatusResponse.parse(data);
}

export async function fetchAdminPhoneChannels(): Promise<PhoneChannelAdminResponse> {
  const data = await apiRequest<unknown>("/api/admin/notification-phone-channels");
  return phoneChannelAdminResponse.parse(data);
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

export async function syncOutlookVisibleRange(input: {
  from: string;
  to: string;
  matterId?: string | null;
  sourceTypes?: Array<"matter_hearing" | "matter_deadline" | "matter_task">;
  limit?: number;
}): Promise<OutlookBulkSyncResponse> {
  const body: Record<string, unknown> = {
    from: input.from,
    to: input.to,
  };
  if (input.matterId) body.matter_id = input.matterId;
  if (input.sourceTypes) body.source_types = input.sourceTypes;
  if (typeof input.limit === "number") body.limit = input.limit;
  const data = await apiRequest<unknown>("/api/calendar/sync/outlook", {
    method: "POST",
    body,
  });
  return outlookBulkSyncResponse.parse(data);
}

export async function syncGoogleCalendarVisibleRange(input: {
  from: string;
  to: string;
  matterId?: string | null;
  sourceTypes?: Array<"matter_hearing" | "matter_task" | "matter_deadline">;
  limit?: number;
}): Promise<OutlookBulkSyncResponse> {
  const data = await apiRequest<unknown>("/api/calendar/sync/google-calendar", {
    method: "POST",
    body: {
      from: input.from,
      to: input.to,
      matter_id: input.matterId ?? null,
      source_types: input.sourceTypes ?? [
        "matter_hearing",
        "matter_task",
        "matter_deadline",
      ],
      limit: input.limit ?? 100,
    },
  });
  return outlookBulkSyncResponse.parse(data);
}

export type EmailInvitationCandidateStatus =
  | "needs_review"
  | "approved_created"
  | "rejected"
  | "duplicate_skipped";

export type EmailInvitationCandidateRecord = {
  id: string;
  company_id: string;
  matter_id: string;
  matter_title: string;
  matter_code: string;
  communication_id: string;
  thread_key: string | null;
  status: EmailInvitationCandidateStatus;
  detected_title: string;
  detected_start_at: string;
  detected_end_at: string | null;
  detected_location: string | null;
  source_preview: string | null;
  confidence_band: "high" | "medium" | "low";
  duplicate_of_candidate_id: string | null;
  created_deadline_id: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailInvitationCandidateListResponse = {
  candidates: EmailInvitationCandidateRecord[];
  pending_count: number;
  duplicate_count: number;
};

export type EmailInvitationCandidateExtractResponse = {
  examined_count: number;
  created_count: number;
  duplicate_count: number;
  candidates: EmailInvitationCandidateRecord[];
};

export async function listEmailInvitationCandidates(input?: {
  status?: EmailInvitationCandidateStatus;
  limit?: number;
}): Promise<EmailInvitationCandidateListResponse> {
  const qs = new URLSearchParams();
  if (input?.status) qs.set("status", input.status);
  if (typeof input?.limit === "number") qs.set("limit", String(input.limit));
  return apiRequest(
    `/api/calendar/email-invitation-candidates${qs.toString() ? `?${qs.toString()}` : ""}`,
  );
}

export async function extractEmailInvitationCandidates(input?: {
  limit?: number;
}): Promise<EmailInvitationCandidateExtractResponse> {
  const body: Record<string, unknown> = {};
  if (typeof input?.limit === "number") body.limit = input.limit;
  return apiRequest("/api/calendar/email-invitation-candidates/extract", {
    method: "POST",
    body,
  });
}

export async function reviewEmailInvitationCandidate(input: {
  candidateId: string;
  action: "approve" | "reject";
}): Promise<EmailInvitationCandidateRecord> {
  return apiRequest(
    `/api/calendar/email-invitation-candidates/${encodeURIComponent(input.candidateId)}`,
    { method: "PATCH", body: { action: input.action } },
  );
}

export type NotificationRuleInput = {
  scope_type: "company" | "matter" | "user";
  scope_id?: string | null;
  event_type: "hearing_upcoming" | "new_order_uploaded" | "stay_status_changed";
  channels: Array<"in_app" | "email" | "sms" | "whatsapp">;
  offset_minutes?: number | null;
  enabled?: boolean;
};

export async function listNotificationRules(): Promise<NotificationRuleListResponse> {
  const data = await apiRequest<unknown>("/api/notification-rules");
  return notificationRuleListResponse.parse(data);
}

export async function createNotificationRule(
  input: NotificationRuleInput,
): Promise<NotificationRuleRecord> {
  const data = await apiRequest<unknown>("/api/notification-rules", {
    method: "POST",
    body: input,
  });
  return notificationRuleRecord.parse(data);
}

export async function updateNotificationRule(
  ruleId: string,
  input: Partial<NotificationRuleInput>,
): Promise<NotificationRuleRecord> {
  const data = await apiRequest<unknown>(`/api/notification-rules/${ruleId}`, {
    method: "PATCH",
    body: input,
  });
  return notificationRuleRecord.parse(data);
}

export async function deleteNotificationRule(ruleId: string): Promise<void> {
  await apiRequest<void>(`/api/notification-rules/${ruleId}`, {
    method: "DELETE",
  });
}

export async function fetchMatterCommunications(
  matterId: string,
): Promise<CommunicationListResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/communications`,
  );
  return communicationListResponse.parse(data);
}

export async function fetchMatterCommunicationTimeline(input: {
  matterId: string;
  filter?: CommunicationTimelineFilter;
}): Promise<CommunicationTimelineResponse> {
  const params = new URLSearchParams();
  if (input.filter && input.filter !== "all") {
    params.set("filter", input.filter);
  }
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/communications/timeline${suffix}`,
  );
  return communicationTimelineResponse.parse(data);
}

export async function createMatterCommunication(input: {
  matterId: string;
  channel: CommunicationChannel;
  body: string;
  direction?: CommunicationDirection;
  subject?: string | null;
  recipient_name?: string | null;
  recipient_email?: string | null;
  recipient_phone?: string | null;
  occurred_at?: string | null;
  client_id?: string | null;
}): Promise<CommunicationRecord> {
  const { matterId, ...rest } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/communications`,
    { method: "POST", body: rest },
  );
  return communicationRecord.parse(data);
}

// Phase B M11 slice 2 — email templates + Compose & send.
export async function listEmailTemplates(
  includeInactive = false,
): Promise<EmailTemplateListResponse> {
  const path = includeInactive
    ? "/api/admin/email-templates?include_inactive=true"
    : "/api/admin/email-templates";
  const data = await apiRequest<unknown>(path);
  return emailTemplateListResponse.parse(data);
}

export async function createEmailTemplate(input: {
  name: string;
  kind: string;
  subject_template: string;
  body_template: string;
  description?: string | null;
  variables?: EmailTemplateVariable[];
}): Promise<EmailTemplateRecord> {
  const data = await apiRequest<unknown>("/api/admin/email-templates", {
    method: "POST",
    body: input,
  });
  return emailTemplateRecord.parse(data);
}

export async function updateEmailTemplate(input: {
  templateId: string;
  expected_updated_at: string;
  name?: string;
  kind?: string;
  subject_template?: string;
  body_template?: string;
  description?: string | null;
  variables?: EmailTemplateVariable[];
}): Promise<EmailTemplateRecord> {
  const { templateId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/admin/email-templates/${templateId}`,
    { method: "PATCH", body },
  );
  return emailTemplateRecord.parse(data);
}

export async function archiveEmailTemplate(
  templateId: string,
): Promise<EmailTemplateRecord> {
  const data = await apiRequest<unknown>(
    `/api/admin/email-templates/${templateId}`,
    { method: "DELETE" },
  );
  return emailTemplateRecord.parse(data);
}

export async function renderEmailTemplate(input: {
  templateId: string;
  variables: Record<string, string>;
}): Promise<EmailRenderResponse> {
  const data = await apiRequest<unknown>(
    `/api/admin/email-templates/${input.templateId}/render`,
    { method: "POST", body: { variables: input.variables } },
  );
  return emailRenderResponse.parse(data);
}

export async function sendMatterEmail(input: {
  matterId: string;
  templateId: string;
  recipient_email: string;
  recipient_name?: string | null;
  variables: Record<string, string>;
  client_id?: string | null;
  preview_token: string;
}): Promise<CommunicationRecord> {
  const { matterId, ...rest } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/communications/send-email`,
    {
      method: "POST",
      body: {
        template_id: rest.templateId,
        recipient_email: rest.recipient_email,
        recipient_name: rest.recipient_name,
        variables: rest.variables,
        client_id: rest.client_id,
        preview_token: rest.preview_token,
      },
    },
  );
  return communicationRecord.parse(data);
}

// Phase B M11 slice 3 — KYC lifecycle.
export type KycDocumentInput = {
  name: string;
  document_type?: string | null;
  status?:
    | "required"
    | "requested"
    | "submitted"
    | "received"
    | "verified"
    | "rejected"
    | "expired"
    | "pending";
  note?: string | null;
  attachment_id?: string | null;
  expires_on?: string | null;
};

export async function submitClientKyc(input: {
  clientId: string;
  documents: KycDocumentInput[];
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/clients/${input.clientId}/kyc/submit`,
    { method: "POST", body: { documents: input.documents } },
  );
}

/**
 * Approve a submitted KYC pack. `reviewedDocumentIds` must name every file in
 * the client's current pack; the API refuses an approval of a pack that
 * changed after the reviewer loaded it (BUG-003).
 */
export async function verifyClientKyc(input: {
  clientId: string;
  reviewedDocumentIds: string[];
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/clients/${input.clientId}/kyc/verify`,
    { method: "POST", body: { reviewed_document_ids: input.reviewedDocumentIds } },
  );
}

export async function rejectClientKyc(input: {
  clientId: string;
  reason: string;
  reviewedDocumentIds?: string[];
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/clients/${input.clientId}/kyc/reject`,
    {
      method: "POST",
      body: { reason: input.reason, reviewed_document_ids: input.reviewedDocumentIds ?? [] },
    },
  );
}

// BUG-003 — uploaded KYC files. Types, requirements, accepted extensions and
// the size cap all come from the API so the form offers only what the
// validator accepts.
export type KycDocumentType = components["schemas"]["KycDocumentTypeOption"]["value"];
export type ClientKycDocument = components["schemas"]["ClientKycDocumentRecord"];
export type ClientKycDocumentList = components["schemas"]["ClientKycDocumentListResponse"];
export type KycRequirement = components["schemas"]["KycRequirementRecord"];
export type KycDocumentTypeOption = components["schemas"]["KycDocumentTypeOption"];

function clientKycDocumentsPath(clientId: string): string {
  return `/api/clients/${encodeURIComponent(clientId)}/kyc/documents`;
}

export async function listClientKycDocuments(clientId: string): Promise<ClientKycDocumentList> {
  return apiRequest<ClientKycDocumentList>(clientKycDocumentsPath(clientId));
}

export async function uploadClientKycDocument(input: {
  clientId: string;
  documentType: KycDocumentType;
  label?: string | null;
  file: File;
}): Promise<ClientKycDocument> {
  const body = new FormData();
  body.append("document_type", input.documentType);
  if (input.label && input.label.trim()) body.append("label", input.label.trim());
  body.append("file", input.file);
  return apiRequest<ClientKycDocument>(clientKycDocumentsPath(input.clientId), {
    method: "POST",
    body,
  });
}

export async function removeClientKycDocument(input: {
  clientId: string;
  documentId: string;
}): Promise<void> {
  await apiRequest<void>(
    `${clientKycDocumentsPath(input.clientId)}/${encodeURIComponent(input.documentId)}`,
    { method: "DELETE" },
  );
}

export async function fetchClientKycDocumentBlob(input: {
  clientId: string;
  documentId: string;
  inline?: boolean;
  signal?: AbortSignal;
}): Promise<Blob> {
  const path = `${clientKycDocumentsPath(input.clientId)}/${encodeURIComponent(
    input.documentId,
  )}/download${input.inline ? "?inline=true" : ""}`;
  const { blob } = await apiDownloadRequest(path, { signal: input.signal });
  return blob;
}

// SaaS billing, checkout, tenant usage, and founder-only platform admin.
export type BillingInterval = "month" | "year" | "one_time" | "custom";
export type BillingCheckoutType =
  | "new_subscription"
  | "renewal"
  | "upgrade"
  | "topup"
  | "addon"
  | "manual_invoice";

export async function fetchBillingPlans(): Promise<BillingPlansResponse> {
  const data = await apiRequest<unknown>("/api/billing/plans");
  return billingPlansResponse.parse(data);
}

export async function fetchCurrentBilling(): Promise<BillingCurrentResponse> {
  const data = await apiRequest<unknown>("/api/billing/current");
  return billingCurrentResponse.parse(data);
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

export async function fetchBillingCheckout(
  sessionId: string,
): Promise<BillingCheckoutResponse> {
  const data = await apiRequest<unknown>(
    `/api/billing/checkout/${encodeURIComponent(sessionId)}`,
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

export async function fetchBillingUsage(): Promise<BillingUsageReportResponse> {
  const data = await apiRequest<unknown>("/api/billing/usage");
  return billingUsageReportResponse.parse(data);
}

export async function fetchBillingSpendReport(): Promise<BillingUsageReportResponse> {
  const data = await apiRequest<unknown>("/api/billing/reports/spend");
  return billingUsageReportResponse.parse(data);
}

export async function fetchBillingCreditLedger(): Promise<BillingCreditLedgerResponse> {
  const data = await apiRequest<unknown>("/api/billing/credit-ledger");
  return billingCreditLedgerResponse.parse(data);
}

export async function fetchBillingInvoices(): Promise<BillingInvoiceListResponse> {
  const data = await apiRequest<unknown>("/api/billing/invoices");
  return billingInvoiceListResponse.parse(data);
}

export async function fetchBillingAddOns(): Promise<BillingPlansResponse> {
  const data = await apiRequest<unknown>("/api/billing/add-ons");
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

/**
 * Save a fetched file under the server's name (RFC 6266 `filename*` first),
 * else the caller's name; a caller's name without an extension (an IP document
 * display name) takes the extension of the response's content type.
 */
function saveDownloadedBlob(blob: Blob, headers: Headers, fallbackName: string): void {
  const fallback = nameWithExtension(fallbackName, blob.type, "caseops-download.bin");
  saveBlob(blob, fileNameFromDisposition(headers.get("content-disposition"), fallback));
}

export async function downloadApiFile(path: string, fallbackName: string): Promise<void> {
  const url = path.startsWith("http")
    ? path
    : `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  let response: FetchedBlob;
  let receivedHeaders = false;
  try {
    response = await fetchBlobWithTimeout(url, {
      credentials: "include",
      headers: { Accept: "*/*" },
    }, undefined, () => { receivedHeaders = true; });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    // Hand an unreachable request to the browser; a body that failed after
    // headers is reported, not silently retried.
    if (!receivedHeaders && startBrowserDownload(url, fallbackName)) {
      return;
    }
    if (err instanceof NetworkError) throw err;
    throw new NetworkError(
      "Could not reach the workspace API. Check your connection and try again.",
      err,
    );
  }
  if (!response.ok) {
    let detail = `Download failed (${response.status}).`;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(await response.blob.text());
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof (parsed as Record<string, unknown>).detail === "string"
      ) {
        detail = (parsed as Record<string, string>).detail;
      }
    } catch {
      /* ignore non-JSON download errors */
    }
    throw new ApiError(response.status, detail, parsed, null);
  }
  saveDownloadedBlob(response.blob, response.headers, fallbackName);
}

function startBrowserDownload(url: string, fallbackName: string): boolean {
  if (typeof document === "undefined") return false;
  const a = document.createElement("a");
  a.href = url;
  a.download = fallbackName;
  a.rel = "noopener noreferrer";
  a.target = "_blank";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

export async function fetchPlatformOverview(): Promise<PlatformOverviewResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/overview");
  return platformOverviewResponse.parse(data);
}

export async function fetchPlatformEnrollments(): Promise<PlatformEnrollmentsResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/enrollments");
  return platformEnrollmentsResponse.parse(data);
}

export async function fetchPlatformProfitReport(): Promise<PlatformProfitReportResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/profit-report");
  return platformProfitReportResponse.parse(data);
}

export async function fetchPlatformCompanyProfitability(): Promise<PlatformCompanyProfitabilityResponse> {
  const data = await apiRequest<unknown>(
    "/api/platform-admin/companies/profitability",
  );
  return platformCompanyProfitabilityResponse.parse(data);
}

export async function fetchPlatformProviderEvents(input?: {
  q?: string;
}): Promise<PlatformProviderEventsResponse> {
  const params = new URLSearchParams();
  if (input?.q) params.set("q", input.q);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiRequest<unknown>(`/api/platform-admin/provider-events${suffix}`);
  return platformProviderEventsResponse.parse(data);
}

export async function fetchPlatformMarginAlerts(): Promise<PlatformMarginAlertsResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/margin-alerts");
  return platformMarginAlertsResponse.parse(data);
}

export async function fetchPlatformIntegrations(): Promise<ConnectorRegistryResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/integrations");
  return connectorRegistryResponse.parse(data);
}

export async function fetchPlatformConnectorHealth(): Promise<ConnectorHealthListResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/integrations/health");
  return connectorHealthListResponse.parse(data);
}

export async function fetchProviderCostProfiles(): Promise<ProviderCostProfileListResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/cost-profiles");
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

export async function fetchMarginSimulations(): Promise<MarginSimulationListResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/margin-simulations");
  return marginSimulationListResponse.parse(data);
}

export async function fetchMarginReadiness(): Promise<MarginReadinessResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/margin-readiness");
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

export async function reprocessPlatformProviderEvent(eventId: string): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/platform-admin/provider-events/${encodeURIComponent(eventId)}/reprocess`,
    {
      method: "POST",
      body: { reason: "Manual provider event reprocess requested from platform console." },
    },
  );
}

export async function fetchPineLabsUatReadiness(): Promise<PineLabsUatReadinessResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/pine-labs/uat-readiness");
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

export async function fetchProductionBillingSignoff(): Promise<ProductionBillingSignoffResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/billing-signoff");
  return productionBillingSignoffResponse.parse(data);
}

export async function fetchPasswordResetReadiness(): Promise<PasswordResetReadinessResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/password-reset-readiness");
  return passwordResetReadinessResponse.parse(data);
}

export async function fetchPlatformProductionReadiness(): Promise<PlatformProductionReadinessResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/production-readiness");
  return platformProductionReadinessResponse.parse(data);
}

export async function fetchSecretRotationReadiness(): Promise<SecretRotationEvidenceListResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/secret-rotation-readiness");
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

export async function fetchPlatformFinanceReport(report: string): Promise<FinanceListResponse> {
  const data = await apiRequest<unknown>(
    `/api/platform-admin/finance/${encodeURIComponent(report)}`,
  );
  return financeListResponse.parse(data);
}

export async function fetchPlatformSupportMatrix(): Promise<CaseTrackingSupportMatrixAdminResponse> {
  const data = await apiRequest<unknown>("/api/platform-admin/case-tracking/support-matrix");
  return caseTrackingSupportMatrixAdminResponse.parse(data);
}

export async function fetchTenantEnterpriseReadiness(): Promise<TenantEnterpriseReadinessResponse> {
  const data = await apiRequest<unknown>("/api/admin/enterprise-readiness");
  return tenantEnterpriseReadinessResponse.parse(data);
}

export type IpTrademarkParticularVersion = {
  id: string;
  docket_id: string;
  version: number;
  form_key: string;
  form_version: string;
  mark_kind: string;
  representation_json: Record<string, unknown>;
  // nice_edition is absent on rows recorded before the Nice catalogue (BUG-002).
  classes_json: Array<{ class_number: number; specification: string; nice_edition?: string }>;
  use_priority_json: Record<string, unknown> | null;
  parties_json: Array<{ role: string; name: string }>;
  agent_json: Record<string, unknown> | null;
  filing_manifest_json: Array<Record<string, unknown>>;
  readiness_status: string;
  readiness_errors_json: string[];
  finalized_at: string | null;
  created_at: string;
};

export type IpDeadlineIncident = {
  id: string;
  matter_deadline_id: string | null;
  severity: "low" | "medium" | "high" | "critical";
  summary: string;
  impact_json: Record<string, unknown>;
  evidence_snapshot_json: Record<string, string[]>;
  preservation_manifest_sha256: string;
  defect_scope: "record_specific" | "shared_rule" | "shared_source" | "platform_wide";
  defect_fingerprint_sha256: string | null;
  containment: string | null;
  correction_deadline_id: string | null;
  status: "open" | "contained" | "impact_assessed" | "disproved" | "verified";
  impact_scan_completed_at: string | null;
  corrective_action: string | null;
  root_cause: string | null;
  preventive_action: string | null;
  prevention_verified_at: string | null;
  resolution_evidence_reference: string | null;
  resolved_at: string | null;
  verified_at: string | null;
  version: number;
  impacts: Array<{
    id: string;
    record_type: string;
    record_reference_sha256: string;
    relationship: string;
    assessment: "affected" | "not_affected" | "pending";
    scan_method: string;
    evidence_reference: string;
    assessed_by_membership_id: string;
    assessed_at: string;
  }>;
  actions: Array<{
    id: string;
    action_type: string;
    action_status: "planned" | "completed" | "not_available";
    action_reference: string;
    details: string;
    evidence_reference: string;
    recorded_by_membership_id: string;
    recorded_at: string;
  }>;
  notification_decisions: Array<{
    id: string;
    recipient_type: "client" | "insurer" | "regulator" | "court" | "external_counsel";
    recipient_reference_sha256: string;
    decision: "pending" | "notify" | "do_not_notify" | "not_applicable";
    decision_version: number;
    rationale: string;
    approval_evidence_reference: string;
    communication_reference: string | null;
    decided_by_membership_id: string;
    decided_at: string;
  }>;
  kill_switches: Array<{
    id: string;
    feature_id: string;
    status: "active" | "released";
    reason: string;
    activation_evidence_reference: string;
    release_reason: string | null;
    release_evidence_reference: string | null;
    version: number;
  }>;
  created_at: string;
};

export type IpPortfolioFilters = {
  query?: string | null;
  matter_id?: string | null;
  client?: string[];
  proprietor?: string[];
  nice_class?: number[];
  responsible_membership_id?: string[];
  team_id?: string[];
  asset_kind?: string[];
  jurisdiction?: string[];
  office?: string[];
  filing_phase?: string[];
  docket_status?: string[];
  deadline_state?: string[];
  opposition_only?: boolean;
  registry_sync_state?: Array<"current" | "stale" | "failed" | "unavailable">;
  include_inactive?: boolean;
  application_date_from?: string | null;
  application_date_to?: string | null;
  renewal_due_from?: string | null;
  renewal_due_to?: string | null;
  renewal_tracker_state?: IpRenewalTrackerCategory[];
};

export type IpPortfolioDateState = "missing" | "manual" | "imported_unverified" | "verified";
export type IpRenewalTrackerCategory = "upcoming" | "active" | "due_today" | "overdue" | "missing" | "failed";
export type IpRenewalTrackerStatus = "scheduled" | "active" | "sent" | "failed" | "missing_date" | "overdue" | "cancelled";

export type IpPortfolioDatesRecord = {
  docket_id: string;
  current_version: number;
  source_application_on: string | null;
  source_renewal_due_on: string | null;
  source_application_state: IpPortfolioDateState;
  source_renewal_state: IpPortfolioDateState;
};

export type IpRenewalTrackerRow = IpPortfolioDatesRecord & {
  docket_title: string;
  docket_operational: boolean;
  application_numbers: string[];
  nice_classes: number[];
  reminder_start_on: string | null;
  next_reminder_at: string | null;
  timezone: string;
  cadence_days: number;
  delivery_time: string;
  days_remaining: number | null;
  status: IpRenewalTrackerStatus;
  last_attempt_at: string | null;
  delivered_at: string | null;
  last_error: string | null;
};

export type IpRenewalTrackerResponse = {
  rows: IpRenewalTrackerRow[];
  counts: Record<IpRenewalTrackerCategory, number>;
  limit: number;
  next_cursor: string | null;
};

export type IpPortfolioDatesUpdate = {
  expected_current_version: number;
  reason: string;
  application_date?: string | null;
  renewal_due_date?: string | null;
};

export type IpPortfolioDatesResponse = IpPortfolioDatesRecord & { tracker: IpRenewalTrackerRow };

export type IpPortfolioRow = IpPortfolioDatesRecord & {
  source_renewal_alert_at?: string | null;
  source_renewal_alert_status?: string | null;
  source_renewal_alert_body?: string | null;
  /** Status a portfolio import declared (unverified); `filing_phase` is the legal phase. */
  source_declared_status?: string | null;
  /** The import source's own Status wording; shown when it says more than the phase. */
  source_status_text?: string | null;
  application_id: string;
  matter_id: string | null;
  asset_id: string | null;
  asset_kind: string | null;
  asset_title: string | null;
  asset_jurisdiction: string | null;
  docket_title: string;
  docket_status: string;
  primary_identifier: string | null;
  application_numbers: string[];
  opposition_numbers: string[];
  nice_classes: number[];
  goods_services: string[];
  representation_kinds: string[];
  proprietors: string[];
  agents: string[];
  client_name: string | null;
  responsible_lawyer: string | null;
  responsible_membership_id: string | null;
  team_name: string | null;
  team_id: string | null;
  office: string | null;
  jurisdiction: string | null;
  filing_phase: string;
  is_active: boolean;
  lifecycle_version: number;
  pending_identifier_allocation: boolean;
  record_complete: boolean;
  incomplete_reasons: string[];
  open_deadline_count: number;
  unconfirmed_deadline_count: number;
  overdue_deadline_count: number;
  registry_sync_state: "current" | "stale" | "failed" | "unavailable";
  registry_last_success_at: string | null;
  provenance: string[];
  application_created_at: string;
  updated_at: string;
};

export type IpPortfolioResponse = {
  rows: IpPortfolioRow[];
  counts: {
    total: number;
    complete_records: number;
    incomplete_records: number;
    unconfirmed_deadline_records: number;
    overdue_records: number;
    stale_sync_records: number;
    sync_failure_records: number | null;
    registry_sync_state: "available" | "unavailable";
  };
  filters: IpPortfolioFilters;
  limit: number;
  next_cursor: string | null;
};

export type IpPortfolioFamilyMember = {
  application_id: string;
  docket_id: string;
  asset_id: string | null;
  office: string | null;
  jurisdiction: string | null;
  filing_phase: string;
  lifecycle_version: number;
  primary_identifier: string | null;
  open_deadline_count: number;
  overdue_deadline_count: number;
};

export type IpPortfolioFamily = {
  grouping: "mark" | "client";
  family_key: string;
  label: string;
  member_count: number;
  distinct_jurisdictions: string[];
  distinct_filing_phases: string[];
  members: IpPortfolioFamilyMember[];
};

export type IpPortfolioFamilyResponse = {
  grouping: "mark" | "client";
  families: IpPortfolioFamily[];
  ungrouped_member_count: number;
  limit: number;
  next_cursor: string | null;
};

export type IpPortfolioSavedView = {
  id: string;
  name: string;
  filters: IpPortfolioFilters;
  columns: string[];
  is_default: boolean;
  scope: "personal" | "team";
  team_id: string | null;
  editable: boolean;
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpPortfolioExportJob = {
  id: string;
  status: "pending" | "running" | "completed" | "failed";
  format: "csv";
  columns: string[];
  row_limit: number;
  row_count: number | null;
  size_bytes: number | null;
  error: string | null;
  download_ready: boolean;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
};

export type IpPortfolioExportPreview = {
  format: "csv";
  columns: string[];
  row_limit: number;
  row_count: number;
  truncated: boolean;
  omitted_restricted_count: null;
  preview_token: string;
};

export type IpImportRow = {
  id: string;
  row_number: number;
  validation_status: string;
  errors: Array<{ field?: string; code?: string }>;
  commit_status: string;
  commit_error_code: string | null;
  created_docket_id: string | null;
  normalized: Record<string, unknown>;
  duplicate_candidates: Array<{
    docket_id?: string;
    staged_row_id?: string;
    row_number?: number;
    title?: string;
    match_reasons?: string[];
  }>;
  reconciliation_decision: "create_separate" | "link_existing" | "skip" | null;
  reconciled_target_docket_id: string | null;
};

export type IpImportJob = {
  id: string;
  domain: string;
  filename: string;
  source_sha256: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  committed_rows: number;
  failed_rows: number;
  preview_token: string | null;
  preview_expires_at: string | null;
  recovery_available?: boolean;
  commit_batch_size?: number;
  committed_at: string | null;
  creator_label_snapshot: string;
  version: number;
  created_at: string;
};

export type IpImportPreview = {
  job: IpImportJob;
  rows: IpImportRow[];
  preview_expired: boolean;
};

export type BulkImportDomain = "ip_trademark" | "matter" | "employee";

export type BulkImportLifecycle =
  | "staged"
  | "preview_ready"
  | "in_progress"
  | "committed"
  | "committed_with_errors"
  | "failed"
  | "cancelled"
  | "expired";

export type BulkImportJobSummary = {
  id: string;
  domain: BulkImportDomain;
  source_owner:
    | "bulk_import_jobs"
    | "matter_bulk_import_jobs"
    | "employee_bulk_import_jobs";
  read_only_adapter: boolean;
  filename: string;
  content_type: string | null;
  source_sha256: string | null;
  source_status: string;
  status: BulkImportLifecycle;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  committed_rows: number;
  failed_rows: number;
  created_by_membership_id: string | null;
  creator_label: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  completed_at: string | null;
  manifest_url: string;
  error_report_url: string;
};

export type BulkImportHistory = {
  jobs: BulkImportJobSummary[];
  accessible_domains: BulkImportDomain[];
};

export type BulkImportManifest = {
  schema_version: "bulk-import-manifest-v1";
  compatibility_mode: "canonical" | "read_only_adapter";
  job: BulkImportJobSummary;
  file_size_bytes: number | null;
  manifest_format: string | null;
  limitations: string[];
};

export type IpTitleInterest = {
  id: string;
  interest_type: string;
  party_name: string;
  party_role: string | null;
  executed_on: string | null;
  effective_from: string;
  effective_until: string | null;
  related_docket_id: string | null;
  source_recordal_id: string | null;
  scope_json: Record<string, unknown>;
  evidence_reference: string;
  recordal_status: string;
  registry_recorded_on: string | null;
  conflict_flags_json: string[];
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpDocket = {
  id: string;
  company_id: string;
  matter_id: string | null;
  record_type: string;
  title: string;
  primary_identifier: string | null;
  status: string;
  is_active: boolean;
  lifecycle_version: number;
  lifecycle_effective_at: string | null;
  lifecycle_reason: string | null;
  lifecycle_outcome: string | null;
  lifecycle_source: string | null;
  lifecycle_evidence_ref: string | null;
  successor_docket_id: string | null;
  restricted: boolean;
  access_policy_version: number;
  current_version: number;
  current_particulars: IpTrademarkParticularVersion;
  notice_links: Array<Record<string, unknown>>;
  evidence_candidates: IpEvidenceCandidate[];
  deadline_coverages: Array<{
    id: string;
    matter_deadline_id: string;
    responsible_membership_id: string;
    backup_membership_id: string | null;
    coverage_status: string;
    calendar_projection_status: string;
    reassignment_version: number;
    updated_at: string;
  }>;
  deadline_incidents: IpDeadlineIncident[];
  title_interests: IpTitleInterest[];
  related_right_obligations: IpRelatedRightObligation[];
  cost_items: Array<{
    id: string;
    matter_id: string | null;
    category: string;
    description: string;
    /** The amount as originally incurred. `null` when the rate is confidential
     * and the signed-in member does not hold `ip:fees_manage` — read
     * `amount_withheld` to tell that apart from an absent cost. */
    amount_minor: number | null;
    currency: string;
    billable: boolean;
    cost_nature: "actual" | "estimate";
    rate_confidential: boolean;
    amount_withheld: boolean;
    fx_rate: string | null;
    fx_rate_source: string | null;
    fx_converted_at: string | null;
    base_amount_minor: number | null;
    base_currency: string | null;
    evidence_reference: string;
    billing_link_type: "invoice" | "invoice_line_item" | "time_entry" | null;
    billing_link_id: string | null;
    reconciliation_status:
      | "matched"
      | "mismatch"
      | "missing"
      | "unlinked"
      | "estimate"
      | "nonbillable";
    canonical_amount_minor: number | null;
    reconciliation_difference_minor: number | null;
    reconciled_at: string | null;
    lineage_status: "active" | "voided" | "superseded";
    corrects_cost_item_id: string | null;
    replacement_cost_item_id: string | null;
    correction_reason: string | null;
    correction_evidence_reference: string | null;
  }>;
  created_at: string;
  updated_at: string;
};

export type IpRegistryLink = {
  id: string;
  company_id: string;
  docket_id: string;
  application_id: string | null;
  proceeding_id: string | null;
  provider_key: string;
  office: string;
  jurisdiction: string;
  identifier_kind: string;
  raw_identifier: string;
  normalized_identifier: string;
  source_url: string;
  match_status: "candidate" | "confirmed" | "mismatch" | "retired";
  match_confidence: string;
  match_evidence_json: Record<string, unknown>;
  accepted_state_json: Record<string, unknown>;
  terms_version: string | null;
  capability_version: string;
  freshness_status: "never_succeeded" | "current" | "stale" | "failed" | "blocked";
  last_attempted_at: string | null;
  last_successful_at: string | null;
  last_snapshot_id: string | null;
  last_normalized_hash: string | null;
  last_error_redacted: string | null;
  version: number;
  created_by_membership_id: string;
  created_at: string;
  updated_at: string;
};

export type IpRegistrySyncAttempt = {
  id: string;
  company_id: string;
  link_id: string;
  provider_key: string;
  operation_kind: string;
  idempotency_key: string;
  correlation_id: string;
  status: "pending" | "succeeded" | "no_change" | "failed" | "blocked";
  response_class: string;
  external_call: boolean;
  attempts: number;
  replay_of_attempt_id: string | null;
  cost_minor: number;
  currency: string;
  error_redacted: string | null;
  metadata_json: Record<string, unknown>;
  requested_by_membership_id: string;
  started_at: string;
  completed_at: string | null;
  created_at: string;
};

export type IpRegistrySnapshot = {
  id: string;
  company_id: string;
  link_id: string;
  attempt_id: string;
  source_url: string;
  source_retrieved_at: string;
  parser_version: string;
  schema_version: number;
  attribution_json: Record<string, unknown>;
  terms_version: string | null;
  raw_sha256: string;
  normalized_sha256: string;
  raw_json: Record<string, unknown>;
  normalized_json: Record<string, unknown>;
  supersedes_snapshot_id: string | null;
  correction_reason: string | null;
  created_at: string;
};

export type IpRegistrySnapshotSummary = Omit<IpRegistrySnapshot, "raw_json" | "normalized_json">;

export type IpRegistryDiff = {
  id: string;
  company_id: string;
  snapshot_id: string;
  field_path: string;
  change_kind: "added" | "changed" | "removed";
  before_value_json: unknown;
  after_value_json: unknown;
  risk_level: "low" | "high";
  risk_reasons_json: string[];
  policy_version: string;
  resolution_status: "pending" | "accepted" | "rejected" | "mapped" | "deferred";
  resolution_reason: string | null;
  mapped_field_path: string | null;
  resolved_by_membership_id: string | null;
  resolved_at: string | null;
  emitted_event_id: string | null;
  deadline_recalculation_state: "not_applicable" | "required" | "proposed" | "blocked";
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpRegistryWorkspace = {
  link: IpRegistryLink;
  attempts: IpRegistrySyncAttempt[];
  snapshots: IpRegistrySnapshotSummary[];
};

export type IpRegistryWorkspacePage = {
  items: IpRegistryWorkspace[];
  total: number;
  limit: number;
  offset: number;
};

export type IpRegistryDiffPage = {
  items: IpRegistryDiff[];
  total: number;
  limit: number;
  offset: number;
};

export type IpRegistrySnapshotResult = {
  link: IpRegistryLink;
  attempt: IpRegistrySyncAttempt;
  snapshot: IpRegistrySnapshot | null;
  diffs: IpRegistryDiff[];
  no_change: boolean;
  idempotent_replay: boolean;
};

export type IpWatchProfile = {
  id: string;
  company_id: string;
  docket_id: string;
  name: string;
  provider_key: string;
  word_terms_json: string[];
  phonetic_terms_json: string[];
  device_references_json: string[];
  class_numbers_json: number[];
  proprietor_terms_json: string[];
  jurisdictions_json: string[];
  frequency: "publication" | "daily" | "weekly" | "monthly";
  recipient_membership_ids_json: string[];
  max_cost_minor_per_period: number;
  spent_cost_minor_in_period: number;
  cost_currency: string;
  poll_status: "active" | "paused" | "paused_cost_quota" | "disabled";
  pause_reason: string | null;
  last_polled_at: string | null;
  next_poll_at: string | null;
  criteria_version: string;
  version: number;
  created_by_membership_id: string;
  created_at: string;
  updated_at: string;
};

export type IpJournalPublication = {
  id: string;
  company_id: string;
  application_id: string | null;
  provider_key: string;
  journal_number: string;
  journal_date: string;
  publication_kind: "advertisement" | "correction" | "readvertisement";
  application_number: string;
  mark_text: string | null;
  device_reference: string | null;
  proprietor_name: string | null;
  office: string;
  jurisdiction: string;
  class_numbers_json: number[];
  goods_services_json: Record<string, string[]>;
  publication_scope_json: Record<string, unknown>;
  source_url: string;
  source_page: string | null;
  source_status: "available" | "unavailable" | "stale";
  source_retrieved_at: string | null;
  parser_version: string;
  attribution_json: Record<string, unknown>;
  /** What the operator captured with the entry (extract, saved-page reference, notes). */
  raw_evidence_json: Record<string, unknown>;
  source_fingerprint: string;
  supersedes_publication_id: string | null;
  correction_reason: string | null;
  ingestion_delay_hours: number;
  created_at: string;
};

/** Manual capture of an official journal entry; at least one of extract or reference. */
export type IpJournalCapturedEvidence = {
  capture_method: "manual";
  extract_text?: string;
  evidence_reference?: string;
  notes?: string;
};

export type IpJournalPublicationScope =
  | { scope_kind: "full" }
  | { scope_kind: "partial"; published_classes: number[] };

export type IpWatchDisposition =
  | "new"
  | "reviewing"
  | "relevant"
  | "not_relevant"
  | "monitor"
  | "client_instruction"
  | "enforcement_opened"
  | "closed";

export type IpWatchHit = {
  id: string;
  company_id: string;
  profile_id: string;
  publication_id: string;
  duplicate_of_hit_id: string | null;
  compared_mark_json: Record<string, unknown>;
  candidate_mark_json: Record<string, unknown>;
  classes_goods_json: Record<string, unknown>;
  similarity_evidence_json: Record<string, unknown>;
  ai_advisory: boolean;
  advisory_notice: string;
  source_url: string;
  source_status: "available" | "unavailable" | "stale";
  source_snapshot_json: Record<string, unknown>;
  hit_date: string;
  stale_source_alert: boolean;
  deadline_confirmation_state: "pending_confirmation" | "confirmed" | "superseded";
  disposition: IpWatchDisposition;
  disposition_reason: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  reviewer_decision_json: Record<string, unknown>;
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpJournalIngestionRun = {
  id: string;
  provider_key: string;
  idempotency_key: string;
  request_sha256: string;
  status: "pending" | "succeeded" | "failed" | "paused_cost_quota";
  external_call: boolean;
  cost_minor: number;
  currency: string;
  publications_seen: number;
  publications_created: number;
  hits_created: number;
  duplicate_hits: number;
  publication_ids_json: string[];
  hit_ids_json: string[];
  stale_source_alert: boolean;
  error_redacted: string | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
};

export type IpWatchHandoff = {
  id: string;
  hit_id: string;
  handoff_kind: "opposition" | "enforcement_matter" | "task" | "deadline" | "client_report_item";
  status: string;
  target_type: string | null;
  target_id: string | null;
  source_snapshot_json: Record<string, unknown>;
  reviewer_decision_json: Record<string, unknown>;
  request_json: Record<string, unknown>;
  error_redacted: string | null;
  completed_at: string | null;
  created_at: string;
};

/**
 * One page (`limit` rows from `offset`) of each watch list. Every `*_total`
 * counts the whole visible list, so a reader states "N of M" and asks for the
 * next offset instead of silently stopping at the page.
 */
export type IpWatchWorkspace = {
  limit: number;
  offset: number;
  profiles: IpWatchProfile[];
  profile_total: number;
  /** Visible profiles that are not running. */
  paused_profile_total: number;
  /** Hits on every visible profile in scope, newest first. */
  hits: IpWatchHit[];
  hit_total: number;
  /** The profiles these hits were compared with when they are on another page. */
  hit_profiles: IpWatchProfile[];
  /** Hit-linked entries plus this page of recorded entries, hits or not. */
  publications: IpJournalPublication[];
  publication_total: number;
  /** The most recent `ingestion_run_limit` runs of `ingestion_run_total`. */
  ingestion_runs: IpJournalIngestionRun[];
  ingestion_run_total: number;
  ingestion_run_limit: number;
  handoffs: IpWatchHandoff[];
  /** Visible profiles a capture is compared with, firm-wide; 0 means intake cannot run. */
  intake_profile_count: number;
};

export type IpJournalIngestResult = {
  run: IpJournalIngestionRun;
  publications: IpJournalPublication[];
  hits: IpWatchHit[];
  idempotent_replay: boolean;
};

export type IpTrackedCaseReference = {
  id: string;
  company_id: string;
  docket_id: string;
  proceeding_id: string;
  tracked_case_id: string;
  link_status: "active" | "mismatch" | "retired";
  purpose: string;
  evidence_reference: string;
  created_by_membership_id: string;
  version: number;
  created_at: string;
  updated_at: string;
  provider: string;
  case_title: string;
  cnr_number: string | null;
  case_number: string | null;
  court_name: string | null;
  current_status: string | null;
  last_provider_successful_at: string | null;
  provider_freshness_status: string;
  update_count: number;
};

export type IpMatterRelationRole =
  | "operational"
  | "litigation"
  | "advisory"
  | "appeal"
  | "enforcement"
  | "billing"
  | "other";

export type IpMatterLink = {
  id: string;
  company_id: string;
  docket_id: string;
  matter_id: string;
  relation_role: IpMatterRelationRole;
  effective_from: string;
  retired_at: string | null;
  source: "manual" | "system" | "migration";
  source_reference: string | null;
  reason: string;
  retirement_reason: string | null;
  created_by_membership_id: string | null;
  retired_by_membership_id: string | null;
  access_mismatch_warning: boolean;
  lifecycle: {
    matter_id: string;
    matter_code: string;
    matter_title: string;
    matter_status: string;
    matter_is_active: boolean;
    docket_id: string;
    docket_title: string;
    docket_status: string;
    docket_is_active: boolean;
  };
  created_at: string;
  updated_at: string;
};

export type IpMatterLinkList = {
  links: IpMatterLink[];
  count: number;
  active_count: number;
  docket_id?: string;
  matter_id?: string;
};

export type IpRenewalState =
  | "due"
  | "instructed"
  | "filing_in_progress"
  | "filed"
  | "accepted"
  | "grace"
  | "overdue"
  | "completed"
  | "cancelled";

export type IpRenewalInstruction = {
  id: string;
  instruction_version: number;
  row_version: number;
  decision: "renew" | "do_not_renew" | "defer" | "clarification_required";
  status: "pending" | "accepted" | "rejected" | "clarification_required" | "superseded";
  scope_json: Record<string, unknown>;
  options_json: Array<Record<string, unknown>>;
  instruction_deadline_at: string | null;
  source_channel: string;
  authority_name: string;
  authority_reference: string | null;
  evidence_refs_json: string[];
  received_at: string;
  acknowledgement_reason: string | null;
  updated_at: string;
};

export type IpRenewalTerm = {
  id: string;
  docket_id: string;
  term_sequence: number;
  registration_event_id: string;
  renewal_deadline_id: string;
  grace_deadline_id: string | null;
  fee_cost_item_id: string | null;
  filing_initiated_reference: string | null;
  filing_event_id: string | null;
  acceptance_event_id: string | null;
  certificate_document_id: string | null;
  next_term_deadline_id: string | null;
  state: IpRenewalState;
  version: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  instructions: IpRenewalInstruction[];
};

export type IpRenewalDeadline = {
  id: string;
  title: string;
  deadline_kind: string;
  result_on: string | null;
  result_at: string | null;
  state: string;
  certainty: string;
  rule_citation: string;
  source_version: string;
  explanation: string;
};

export type IpRenewalWorkflow = {
  docket_id: string;
  docket_title: string;
  primary_identifier: string | null;
  record_type: string;
  term: IpRenewalTerm;
  renewal_deadline: IpRenewalDeadline;
  grace_deadline: IpRenewalDeadline | null;
  fee: {
    id: string;
    category: string;
    description: string;
    cost_nature: string;
    billable: boolean;
    evidence_reference: string;
    billing_link_type: string | null;
    billing_link_id: string | null;
    reconciliation_status: string;
    reconciled_at: string | null;
  } | null;
  reporting_state: IpRenewalState;
  calendar_phase: "due" | "grace" | "overdue" | "closed";
  action_required:
    | "request_instruction"
    | "review_instruction"
    | "record_filing_initiation"
    | "record_filing"
    | "await_registry_acceptance"
    | "record_registry_acceptance"
    | "record_certificate_and_next_term"
    | "resolve_grace_period"
    | "resolve_overdue_term"
    | "none";
  days_until_renewal: number | null;
  days_until_grace_end: number | null;
  state_reconciliation_required: boolean;
  reminders: {
    total: number;
    queued: number;
    sent_or_delivered: number;
    cancelled: number;
    blocked_or_failed: number;
    next_scheduled_for: string | null;
    last_delivered_at: string | null;
  };
};

export type IpRenewalPortfolio = {
  generated_at: string;
  items: IpRenewalWorkflow[];
  counts: Record<IpRenewalState, number> & {
    total: number;
    action_required: number;
  };
};

export type IpHearingReminder = {
  id: string;
  recipient_membership_id: string | null;
  channel: "in_app" | "email" | "sms" | "whatsapp";
  scheduled_for: string;
  schedule_generation: number;
  is_superseded: boolean;
  replacement_generation: number | null;
  status: "queued" | "sent" | "delivered" | "failed" | "cancelled";
  provider: string | null;
  provider_message_id: string | null;
  last_error: string | null;
  attempts: number;
  sent_at: string | null;
  delivered_at: string | null;
  created_at: string;
};

export type IpSharedHearing = {
  id: string;
  company_id: string;
  target_type: "ip_docket";
  target_id: string;
  ip_docket_id: string;
  hearing_on: string;
  time_status: "exact" | "session" | "time_not_published";
  hearing_time: string | null;
  session_label: string | null;
  timezone: string;
  hearing_mode: "physical" | "virtual" | "hybrid" | "unknown";
  location_text: string | null;
  meeting_url: string | null;
  attendee_membership_ids: string[];
  source: string;
  source_ref_type: string | null;
  source_ref_id: string | null;
  responsible_membership_id: string | null;
  forum_name: string;
  judge_name: string | null;
  purpose: string;
  status: "scheduled" | "completed" | "adjourned" | "cancelled";
  outcome_note: string | null;
  reminder_policy: {
    offsets_hours?: number[];
    channels?: Array<"in_app" | "email" | "sms" | "whatsapp">;
    recipient_membership_ids?: string[];
    escalation_membership_id?: string | null;
    date_reminder_local_time?: string;
    critical?: boolean;
  } | null;
  time_confirmation_required: boolean;
  current_schedule_generation: number | null;
  reminders: IpHearingReminder[];
  created_at: string;
};

export type TrademarkApplication = {
  id: string;
  docket_id: string;
  asset_id: string;
  office: string;
  jurisdiction: string;
  filing_phase: string;
  is_active: boolean;
  lifecycle_version: number;
  source_pending_identifier_allocation: boolean;
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpAsset = {
  id: string;
  docket_id: string;
  asset_kind: string;
  jurisdiction: string;
  title: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpIdentifier = {
  id: string;
  docket_id: string;
  application_id: string | null;
  proceeding_id: string | null;
  identifier_kind:
    | "application"
    | "registration"
    | "opposition"
    | "rectification"
    | "cancellation"
    | "non_use_removal"
    | "appeal"
    | "court";
  raw_value: string;
  normalized_value: string;
  office: string;
  jurisdiction: string;
  source: string;
  effective_from: string;
  effective_until: string | null;
  is_primary: boolean;
  reconciliation_status: string;
  supersedes_identifier_id: string | null;
  superseded_by_identifier_id: string | null;
  correction_reason: string | null;
  created_at: string;
};

export type IpProceeding = {
  id: string;
  docket_id: string;
  application_id: string | null;
  proceeding_kind:
    | "opposition"
    | "rectification"
    | "cancellation"
    | "non_use_removal"
    | "appeal"
    | "court";
  side: "applicant" | "opponent" | "claimant" | "respondent" | "other";
  office: string;
  jurisdiction: string;
  stage: string;
  origin_kind: "linked_application" | "registry_event" | "watch_hit" | "manual_intake";
  stage_template_version: string;
  source_pending_identifier_allocation: boolean;
  version: number;
  created_at: string;
  updated_at: string;
};

export type IpDuplicateCandidate = {
  identifier_id: string;
  docket_id: string;
  application_id: string | null;
  proceeding_id: string | null;
  matter_id: string | null;
  raw_value: string;
  normalized_value: string;
  source: string;
  is_primary: boolean;
  reconciliation_status: string;
  docket_title: string;
  docket_status: string;
  docket_restricted: boolean;
  docket_is_active: boolean;
};

export type IpDuplicatePreview = {
  identifier_id: string;
  identifier: IpDuplicateCandidate;
  candidates: IpDuplicateCandidate[];
  decision_token: string;
  automatic_merge_blocked: boolean;
  blocking_reasons: string[];
  allowed_decisions: Array<"distinct" | "supersede">;
};

export type IpCoreRecords = {
  assets: IpAsset[];
  applications: TrademarkApplication[];
  proceedings: IpProceeding[];
  identifiers: IpIdentifier[];
};

export type IpPostRegistrationKind = "rectification" | "cancellation" | "non_use_removal";

export type IpPostRegistrationProfile = {
  proceeding_type: IpPostRegistrationKind;
  legal_basis: string;
  target_right_reference: string;
  applicant_name: string;
  respondent_name: string;
  challenged_scope: Array<{ class_number: number; goods_services_segment: string }>;
  grounds: string[];
  forum: string;
  form_key: string;
  fee_status: "required" | "paid" | "not_required" | "manual_review";
  fee_reference: string | null;
  service_status: "not_started" | "prepared" | "served" | "not_required";
  service_reference: string | null;
  rule_map: {
    template_key: string;
    template_version: string;
    authority_reference: string;
    source_reference: string;
    mutatis_mutandis: boolean;
    mapped_from_rule: string | null;
    mapped_provisions: string[];
    excluded_provisions: string[];
    lawyer_confirmation: string | null;
  };
  lawyer_confirmed_by_membership_id: string;
};

export type IpPostRegistrationWorkspace = {
  proceeding: IpProceeding;
  profile: IpPostRegistrationProfile | null;
  profile_event: IpDocketEvent | null;
  profile_revision_count: number;
  identifiers: IpIdentifier[];
  action_events: IpDocketEvent[];
  active_stay: boolean;
  ready_for_stage_progression: boolean;
  readiness_gaps: string[];
  registration_disposition_is_automatic: false;
};

export type IpOppositionParty = {
  id: string;
  role: "applicant" | "opponent" | "agent" | "counsel";
  party_name: string;
  source: string;
  effective_from: string;
  effective_until: string | null;
};

export type IpOppositionGround = {
  category:
    | "earlier_mark"
    | "passing_off"
    | "well_known_mark"
    | "descriptiveness"
    | "non_distinctive"
    | "prohibited_mark"
    | "bad_faith"
    | "other";
  lawyer_detail: string;
  classification_source: "manual" | "ai_assisted";
};

export type IpOppositionProfile = {
  applicable_rule_version: string;
  forum: string;
  client_instruction_state: "pending" | "confirmed" | "not_required";
  client_instruction_reference: string | null;
  limitation_date: string | null;
  source_notice_reference: string | null;
  source_notice_document_ref: string | null;
  grounds: IpOppositionGround[];
  challenged_scope: Array<{ class_number: number; goods_services_segment: string }>;
  relied_on_rights: Array<{
    mark_or_right: string;
    jurisdiction: string;
    identifier: string | null;
    status: string;
    owner: string;
    goods_services: string;
    reputation_claim: string | null;
    use_claim: string | null;
    evidence_refs: string[];
  }>;
  service: {
    method: string;
    destination: string;
    served_on: string;
    acknowledgement: string | null;
    defect: string | null;
    reservice_on: string | null;
    starts_response_period: boolean;
    evidence_refs: string[];
  } | null;
  lawyer_confirmed_by_membership_id: string;
};

export type IpOppositionWorkspace = {
  proceeding: IpProceeding;
  profile: IpOppositionProfile | null;
  profile_event: IpDocketEvent | null;
  profile_revision_count: number;
  parties: IpOppositionParty[];
  application_identifiers: IpIdentifier[];
  opposition_identifiers: IpIdentifier[];
  linked_matter_id: string | null;
  stage_events: IpDocketEvent[];
  ready_for_stage_progression: boolean;
  readiness_gaps: string[];
};

export type IpOppositionApplicantWorkflow = {
  proceeding_id: string;
  represented_side: "applicant";
  opposition_number_status: "confirmed" | "pending_allocation";
  applicant_actions: IpDocketEvent[];
  deadlines: Array<{
    workflow_stage: "counterstatement_due" | "applicant_evidence_due";
    deadline: IpLegalDeadline;
  }>;
  next_required_action:
    | "record_opposition_number"
    | "propose_counterstatement_deadline"
    | "confirm_counterstatement_deadline"
    | "advance_to_counterstatement_due"
    | "file_counterstatement"
    | "record_counterstatement_service"
    | "propose_applicant_evidence_deadline"
    | "confirm_applicant_evidence_deadline"
    | "record_applicant_evidence_decision"
    | "await_opponent_or_later_stage";
};

export type IpOppositionOpponentWorkflow = {
  proceeding_id: string;
  represented_side: "opponent";
  opposition_number_status: "confirmed" | "pending_allocation";
  client_instruction_status: "pending" | "confirmed" | "not_required";
  opponent_actions: IpDocketEvent[];
  deadlines: Array<{
    workflow_stage: "notice_filing_due" | "opponent_evidence_due" | "reply_evidence_due";
    deadline: IpLegalDeadline;
  }>;
  corrective_task_id: string | null;
  next_required_action:
    | "watch_hit_closed_no_proceeding"
    | "propose_notice_filing_deadline"
    | "confirm_notice_filing_deadline"
    | "record_client_instruction_escalation"
    | "await_client_instruction"
    | "file_notice"
    | "correct_rejected_notice"
    | "advance_to_notice_filed"
    | "record_opposition_number"
    | "advance_to_service_pending"
    | "record_notice_service"
    | "await_counterstatement"
    | "propose_opponent_evidence_deadline"
    | "confirm_opponent_evidence_deadline"
    | "record_opponent_evidence_decision"
    | "await_applicant_evidence"
    | "propose_reply_evidence_deadline"
    | "confirm_reply_evidence_deadline"
    | "record_reply_evidence_decision"
    | "await_hearing_or_later_stage";
  /** Readiness gaps that refuse a deadline proposal now (the proposer's own predicate). */
  deadline_proposal_gaps: string[];
};

export type IpOppositionSharedWorkflow = {
  proceeding_id: string;
  represented_side: "applicant" | "opponent";
  current_stage: string;
  shared_actions: IpDocketEvent[];
  application_scopes: Array<{
    id: string;
    class_number: number;
    specification: string;
    effective_from: string;
    source: string;
  }>;
  active_deadlines: IpLegalDeadline[];
  shared_hearings: Array<{
    id: string;
    hearing_on: string;
    time_status: string;
    forum_name: string;
    purpose: string;
    status: string;
  }>;
  /** Choices built from the write validators' own predicates. */
  appeal_proceedings: Array<{
    id: string;
    office: string;
    stage: string;
    appeal_identifiers: string[];
  }>;
  related_applications: Array<{
    id: string;
    application_number: string | null;
    office: string;
    filing_phase: string;
  }>;
  disposition_trigger_events: IpDocketEvent[];
  /** Hearing statuses each hearing-bound record accepts, from the validators' table. */
  hearing_statuses_by_action?: Record<string, string[]>;
  next_required_action:
    | "complete_role_workflow"
    | "record_evidence_package"
    | "advance_to_hearing"
    | "schedule_hearing"
    | "record_hearing_preparation"
    | "await_hearing"
    | "record_post_hearing_note"
    | "advance_to_order"
    | "record_order"
    | "review_appeal_or_close"
    | "link_appeal"
    | "complete_appeal_or_close"
    | "closed";
};

export type IpDocketEvent = {
  id: string;
  company_id: string;
  docket_id: string;
  sequence: number;
  application_id: string | null;
  proceeding_id: string | null;
  event_kind: string;
  source: string;
  source_reference: string | null;
  effective_at: string;
  entered_at: string;
  responsible_membership_id: string;
  entered_by_membership_id: string;
  reason: string | null;
  evidence_refs_json: string[];
  document_refs_json: string[];
  resulting_stage: string | null;
  resulting_deadline_refs_json: string[];
  before_phase: string | null;
  after_phase: string | null;
  candidate_status: string;
  supersedes_event_id: string | null;
  correction_reason: string | null;
  reconciles_event_id: string | null;
  reconciliation_decision: string | null;
  payload_json: Record<string, unknown>;
  created_at: string;
};

export type IpRecordalType =
  | "renewal"
  | "restoration"
  | "assignment"
  | "transmission"
  | "name_change"
  | "address_change"
  | "address_for_service_change"
  | "registered_user"
  | "licence"
  | "association"
  | "division"
  | "limitation"
  | "disclaimer"
  | "certified_copy"
  | "well_known_mark";

export type IpRecordalStatus =
  | "draft"
  | "ready"
  | "filed"
  | "defective"
  | "accepted"
  | "rejected"
  | "withdrawn";

export type IpRecordalPartyRole =
  | "registered_proprietor"
  | "assignor"
  | "assignee"
  | "transmitter"
  | "transmittee"
  | "licensor"
  | "licensee"
  | "registered_user"
  | "applicant"
  | "subject"
  | "authorized_signatory";

export type IpRecordalTransactionKind =
  | "review_approved"
  | "filed"
  | "acknowledgement_received"
  | "defect_noted"
  | "corrected"
  | "accepted"
  | "rejected"
  | "withdrawn";

export type IpRecordalParty = {
  role: IpRecordalPartyRole;
  name: string;
  identifier: string | null;
  address: string | null;
  evidence_reference: string;
};

export type IpRecordal = {
  id: string;
  company_id: string;
  docket_id: string;
  recordal_type: IpRecordalType;
  legal_basis: string;
  form_code: string;
  parties_json: IpRecordalParty[];
  executed_on: string | null;
  effective_on: string | null;
  affected_registration_refs_json: string[];
  affected_classes_json: number[];
  scope_json: Record<string, unknown>;
  supporting_instrument_refs_json: string[];
  fee_cost_item_refs_json: string[];
  filing_evidence_refs_json: string[];
  acceptance_evidence_refs_json: string[];
  deadline_rule_key: string | null;
  registry_snapshot_id: string | null;
  status: IpRecordalStatus;
  version: number;
  created_by_membership_id: string;
  updated_by_membership_id: string;
  created_at: string;
  updated_at: string;
};

/** A row of GET /api/ip/recordals: the recordal plus its docket's title. */
export type IpRecordalListItem = IpRecordal & { docket_title: string };

export type IpRecordalWorkspace = {
  recordal: IpRecordal;
  docket: IpDocket;
  /** Current instruments this docket can cite (the transaction picker). */
  documents: IpDocument[];
  /** What this recordal cites, current or retired, for its own history labels. */
  cited_documents: IpDocument[];
  registry_workspaces: IpRegistryWorkspace[];
  deadline_workspace: IpDeadlineWorkspace;
  transactions: IpDocketEvent[];
  title_interests: IpTitleInterest[];
  current_registered_interests: IpTitleInterest[];
  pending_interests: IpTitleInterest[];
};

export type MadridRecord = {
  id: string;
  company_id: string;
  docket_id: string;
  record_kind: "international_registration" | "international_designation";
  direction: "outbound" | "inbound";
  parent_registration_id: string | null;
  basic_application_id: string | null;
  international_application_number: string | null;
  ir_number: string | null;
  wipo_reference: string;
  holder_name: string;
  mark_name: string;
  office_of_origin: string | null;
  designated_member_code: string | null;
  designated_office: string | null;
  jurisdiction: string | null;
  designation_kind: "original" | "subsequent" | null;
  classes_json: number[];
  goods_services_json: Record<string, string>;
  priority_claims_json: Array<Record<string, unknown>>;
  form_kind: string | null;
  wipo_status: string | null;
  national_status: string | null;
  local_agent_name: string | null;
  source_url: string;
  source_reference: string;
  source_retrieved_at: string;
  application_date: string | null;
  international_registration_date: string | null;
  designation_effective_date: string | null;
  notification_date: string | null;
  publication_date: string | null;
  statement_date: string | null;
  dependency_end_date: string | null;
  renewal_due_date: string | null;
  version: number;
  created_by_membership_id: string;
  updated_by_membership_id: string;
  created_at: string;
  updated_at: string;
};

export type MadridWorkspace = {
  record: MadridRecord;
  docket: IpDocket;
  parent: MadridRecord | null;
  designations: MadridRecord[];
  events: IpDocketEvent[];
  deadlines: IpLegalDeadline[];
  documents: IpDocument[];
  costs: IpDocket["cost_items"];
  unresolved_source_candidates: IpDocketEvent[];
  data_quality_gaps: string[];
  next_required_actions: string[];
  provider_mode: "manual_sourced_only" | "contracted_sync";
  provider_activation_blockers: string[];
};

export type MadridActionKind =
  | "form_prepared"
  | "fee_recorded"
  | "office_of_origin_certified"
  | "wipo_irregularity"
  | "international_registration_recorded"
  | "wipo_notification_recorded"
  | "national_examination_recorded"
  | "provisional_refusal_recorded"
  | "response_filed"
  | "publication_recorded"
  | "opposition_recorded"
  | "grant_statement_recorded"
  | "refusal_statement_recorded"
  | "dependency_impact_review"
  | "central_attack_impact_review"
  | "source_snapshot"
  | "source_reconciliation"
  | "local_agent_instruction"
  | "subsequent_designation_recorded"
  | "change_recorded"
  | "renewal_transaction";

export type IpDocketEventInput = {
  lifecycleVersion: number;
  applicationId?: string | null;
  applicationVersion?: number | null;
  eventKind: string;
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  evidenceRefs: string[];
  documentRefs: string[];
  source?: "manual" | "registry";
  sourceReference?: string | null;
  candidateStatus?: "candidate" | "confirmed" | "reconciled" | "rejected";
  supersedesEventId?: string | null;
  correctionReason?: string | null;
  reconcilesEventId?: string | null;
  reconciliationDecision?: "same_fact" | "keep_separate" | "reject_candidate" | null;
  acknowledgedExceptionCodes?: string[];
  correspondence?: {
    direction: "inward" | "outward";
    received_at?: string | null;
    due_at?: string | null;
    prepared_at?: string | null;
    approved_at?: string | null;
    filed_at?: string | null;
    accepted_at?: string | null;
  } | null;
};

export type IpDocketEventPreview = {
  docket_id: string;
  lifecycle_version: number;
  current_phase: string;
  proposed_phase: string | null;
  backdated: boolean;
  recalculation_required: boolean;
  duplicate_candidate_ids: string[];
  checklist: Array<{
    category: string;
    key: string;
    label: string;
    required: boolean;
    satisfied: boolean;
    evidence_refs: string[];
  }>;
  unresolved_exception_codes: string[];
  operational_effects_are_proposals: true;
  filing_claimed: false;
};

export type IpProsecutionWorkspace = {
  docket_id: string;
  lifecycle_status: string;
  lifecycle_version: number;
  current_phase: string;
  registry_freshness: "not_configured" | "candidate_pending" | "current";
  data_quality_gaps: string[];
  unconfirmed_deadline_refs: string[];
  conflicting_event_ids: string[];
  events: IpDocketEvent[];
  operational_completion_count: number;
  filing_evidence_count: number;
  registry_acceptance_count: number;
  final_disposition_count: number;
};

export type IpLifecycleInput = {
  lifecycleVersion: number;
  toStatus: "ready" | "abandoned" | "transferred" | "retired" | "closed";
  effectiveAt: string;
  reason: string;
  outcome: string;
  evidenceRef: string;
  successorDocketId?: string | null;
  acknowledgedExceptionCodes?: string[];
  secondApproverMembershipId?: string | null;
  linkedMatterHandling: "retain" | "reviewed" | "not_linked";
};

export type IpLifecyclePreview = {
  docket_id: string;
  from_status: string;
  to_status: string;
  expected_lifecycle_version: number;
  impacts: Array<{
    impact_kind: string;
    record_id: string;
    current_state: string;
    proposed_outcome: string;
    blocking: boolean;
    blocker_code: string | null;
  }>;
  blocker_codes: string[];
  requires_exception_acknowledgement: boolean;
  reopen_without_child_resurrection: boolean;
};

export type IpLifecycleTransition = {
  docket_id: string;
  status: string;
  is_active: boolean;
  lifecycle_version: number;
  successor_docket_id: string | null;
  event: IpDocketEvent;
};

export type IpEvidenceCandidate = {
  id: string;
  source_type: string;
  source_id: string;
  source_fingerprint: string;
  evidence_kind: string;
  suggested_link_kind: "correspondence" | "service" | "instruction" | "official_notice";
  status: "needs_review" | "duplicate" | "accepted" | "rejected";
  accepted_effect: string | null;
  duplicate_of_candidate_id: string | null;
  metadata_json: Record<string, unknown> | null;
  reviewed_at: string | null;
  created_at: string;
};

export type IpRelatedRightObligation = {
  id: string;
  title_interest_id: string | null;
  obligation_type: string;
  title: string;
  due_on: string | null;
  owner_membership_id: string;
  matter_deadline_id: string | null;
  status: "open" | "completed";
  evidence_reference: string;
  completion_evidence_reference: string | null;
  completed_at: string | null;
};

export type IpCostReconciliationReport = {
  generated_at: string;
  docket_id: string;
  accounting_owner: "matter_billing";
  rows: Array<{
    cost_item_id: string;
    billing_link_type: string | null;
    billing_link_id: string | null;
    evidence_amount_minor: number;
    canonical_amount_minor: number | null;
    difference_minor: number | null;
    currency: string;
    /** What was actually compared against the ledger: the converted amount
     * when the cost preserves a conversion, otherwise the original. */
    comparison_amount_minor: number;
    comparison_currency: string;
    status:
      | "matched"
      | "mismatch"
      | "missing"
      | "unlinked"
      | "estimate"
      | "nonbillable";
    lineage_status: "active" | "voided" | "superseded";
    included_in_totals: boolean;
    replacement_cost_item_id: string | null;
  }>;
  matched_count: number;
  mismatch_count: number;
  missing_count: number;
  unlinked_count: number;
  estimate_count: number;
  nonbillable_count: number;
  voided_count: number;
  superseded_count: number;
  checksum_sha256: string;
};

export type IpFeatureBlockedReason =
  | "unknown_feature"
  | "missing_capability"
  | "missing_entitlement"
  | "rollout_disabled"
  | "rollout_expired"
  | "workspace_not_configured"
  | "tenant_disabled"
  | "readiness_test_failed"
  | "incident_kill_switch"
  /** No outside provider can serve the feature yet; only in `blocked_reasons`. */
  | "provider_not_configured";

export type IpFeatureReadiness = {
  feature_id: string;
  available: boolean;
  reason: IpFeatureBlockedReason | "available";
  /** Every failing gate, in server order; `reason` is its first entry. */
  blocked_reasons?: IpFeatureBlockedReason[];
  owner: string;
  required_capabilities: string[];
  missing_capabilities: string[];
  entitlement_key: string | null;
  entitled: boolean;
  rollout_flag: string | null;
  rollout_enabled: boolean;
  rollout_expires_at: string | null;
  manual_fallback_feature_id: string | null;
  blocked_by_incident_id: string | null;
};

export type IpWorkspaceConfiguration = {
  id: string;
  version: number;
  enabled_asset_types_json: string[];
  jurisdictions_json: string[];
  offices_json: string[];
  timezone: string;
  holiday_calendar_key: string;
  working_day_policy_json: Record<string, unknown>;
  document_taxonomy_version: string;
  event_catalog_version: string;
  deadline_rule_versions_json: Record<string, string>;
  notification_channels_json: string[];
  renewal_reminder_cadence_days: number;
  renewal_reminder_delivery_time: string;
  critical_event_policy_json: Record<string, unknown>;
  escalation_owner_membership_id: string;
  provider_keys_json: string[];
  provider_terms_version: string | null;
  provider_terms_accepted_by_membership_id: string | null;
  provider_terms_accepted_at: string | null;
  enabled_automations_json: string[];
  workspace_enabled: boolean;
  updated_by_membership_id: string;
  created_at: string;
  updated_at: string;
};

export type IpWorkspaceTestResult = {
  id: string;
  configuration_id: string;
  config_version: number;
  test_kind: "connection" | "notification" | "source_open" | "deadline_calculation";
  feature_id: "registry_sync" | "deadline_automation" | "notification_automation";
  provider_key: string | null;
  status: "passed" | "failed";
  failure_code: string | null;
  details_json: Record<string, unknown>;
  performed_by_membership_id: string;
  performed_at: string;
};

export type IpDocumentTaxonomyReadiness = {
  taxonomy_version: string;
  total_entry_count: number;
  active_entry_count: number;
  ready: boolean;
};

export type IpWorkspaceConfigurationStatus = {
  configuration: IpWorkspaceConfiguration | null;
  tests: IpWorkspaceTestResult[];
  ready_for_manual_docketing: boolean;
  enablement_blockers: string[];
  provider_adapters: ProviderAdapterContractRecord[];
  document_taxonomy?: IpDocumentTaxonomyReadiness;
};

export type IpWorkspaceReadiness = {
  timezone: string;
  workspace_available: boolean;
  manual_docketing_available: boolean;
  configuration_status?: IpWorkspaceConfigurationStatus;
  features: IpFeatureReadiness[];
  domains?: import("@/lib/ip/domain-catalog").IpDomainCapability[];
};

/** Why the current viewer cannot take a governance action (server order). */
export type IpGovernanceBlockReason =
  | "not_candidate"
  | "rule_kind_unsupported"
  | "rollout_disabled"
  | "rollout_expired"
  | "missing_entitlement"
  | "missing_capability"
  | "proposer_unavailable"
  | "proposer_cannot_self_approve"
  | "no_qualified_reviewer"
  | "no_other_approver"
  | "fixtures_not_passing"
  | "fixture_calendar_not_active"
  | "fixture_calendar_jurisdiction_mismatch";

export type IpGovernanceActionDecision = {
  available: boolean;
  code: "available" | IpGovernanceBlockReason;
  reasons: IpGovernanceBlockReason[];
  required_capability: string;
  entitlement_key: string;
  /** Null for working calendars, which are outside the rollout fence. */
  rollout_flag: string | null;
};

export type IpDeadlineGovernanceProjection = {
  calendar_proposal: IpGovernanceActionDecision;
  calendar_activation: IpGovernanceActionDecision;
  rule_proposal: IpGovernanceActionDecision;
  rule_activation: IpGovernanceActionDecision;
};

export type IpDeadlineRuleVersion = {
  id: string;
  rule_set_id: string;
  key: string;
  rule_kind: "deadline" | "fee" | "form" | "evidence" | "workflow";
  jurisdiction: string;
  office: string | null;
  right_kind: string;
  proceeding_kind: string | null;
  role: string | null;
  stage: string;
  version: number;
  status: "candidate" | "approved" | "active" | "retired" | "disabled";
  source_record_id: string;
  source_hash: string;
  source_reference: string;
  effective_from: string;
  effective_until: string | null;
  engine_compatibility: string;
  definition: Record<string, unknown>;
  fixtures: Array<Record<string, unknown>>;
  proposer_label_snapshot: string;
  reviewer_label_snapshot: string | null;
  legal_approver_label_snapshot: string | null;
  fixtures_passed_at: string | null;
  activated_at: string | null;
  disabled_at: string | null;
  created_at: string;
  proposed_by_membership_id: string | null;
  /** Viewer-scoped: the activation validator would accept this viewer now. */
  can_activate: boolean;
  activation_blocked_reason: IpGovernanceBlockReason | null;
  activation_blocked_reasons: IpGovernanceBlockReason[];
  /** Reviewers the activation validator accepts with this viewer as legal approver. */
  eligible_reviewer_membership_ids: string[];
};

export type IpWorkingCalendarVersion = {
  id: string;
  calendar_id: string;
  key: string;
  name: string;
  jurisdiction: string;
  office: string | null;
  version: number;
  status: "candidate" | "approved" | "active" | "retired" | "disabled";
  timezone: string;
  weekend_days: number[];
  holidays: string[];
  exceptional_working_days: string[];
  source_priority: string[];
  source_reference: string;
  source_hash: string;
  effective_from: string;
  effective_until: string | null;
  proposer_label_snapshot: string;
  approver_label_snapshot: string | null;
  approved_at: string | null;
  created_at: string;
  proposed_by_membership_id: string | null;
  can_activate: boolean;
  activation_blocked_reason: IpGovernanceBlockReason | null;
  activation_blocked_reasons: IpGovernanceBlockReason[];
  /** The viewer proposed this candidate and may still withdraw it. */
  can_withdraw: boolean;
};

export type IpLegalDeadline = {
  id: string;
  docket_id: string;
  trigger_event_id: string | null;
  rule_version_id: string;
  calendar_version_id: string;
  matter_deadline_id: string | null;
  supersedes_deadline_id: string | null;
  deadline_kind: "legal_deadline" | "internal_target" | "reminder" | "escalation";
  title: string;
  trigger_kind: string;
  base_date: string | null;
  date_precision: string;
  certainty: string;
  result_on: string | null;
  calculation_inputs: Record<string, unknown>;
  calculation_trace: Array<Record<string, unknown>>;
  explanation: string;
  rule_citation: string;
  engine_version: string;
  source_version: string;
  is_critical: boolean;
  state:
    | "provisional"
    | "candidate"
    | "confirmed"
    | "overdue"
    | "completed"
    | "superseded"
    | "cancelled";
  version: number;
  confirmed_at: string | null;
  override_reason: string | null;
  override_evidence_ref: string | null;
  completed_evidence_ref: string | null;
  created_at: string;
  updated_at: string;
  responsibilities: Array<{
    membership_id: string;
    membership_label_snapshot: string;
    role: "primary" | "backup" | "supervisor" | "docketing";
    accepted: boolean;
  }>;
};

export type IpDeadlineException = {
  deadline_id: string;
  docket_id: string;
  exception_kinds: Array<
    | "overdue"
    | "unacknowledged"
    | "unowned"
    | "conflicting"
    | "uncertain"
    | "source_stale"
    | "rule_disabled"
    | "rule_retired"
  >;
  critical: boolean;
  result_on: string | null;
  visible: true;
};

export type IpDeadlineWorkspace = {
  eligible_rule_version_ids: string[];
  /** Members deadline confirmation accepts on this docket (stable Matter and IP-record access). */
  eligible_responsible_membership_ids: string[];
  docket_id: string;
  rules: IpDeadlineRuleVersion[];
  calendars: IpWorkingCalendarVersion[];
  deadlines: IpLegalDeadline[];
  exceptions: IpDeadlineException[];
  automation_state: "explicit_confirmation_only";
  governance: IpDeadlineGovernanceProjection;
};

export type IpCompanyRulePolicy = {
  id: string;
  rule_set_id: string;
  rule_set_key: string;
  rule_kind: IpDeadlineRuleVersion["rule_kind"];
  active_rule_version_id: string;
  active_rule_version: number;
  active_rule_status: IpDeadlineRuleVersion["status"];
  auto_confirm_eligible: boolean;
  auto_confirm_suspended_reason: string | null;
  internal_target_policy: Record<string, unknown>;
  version: number;
  updater_label_snapshot: string;
  updated_at: string;
};

export type IpDeadlineImpact = {
  deadline_id: string;
  expected_version: number;
  impact_token: string;
  operational_deadline_ids: string[];
  notification_intent_ids: string[];
  active_responsibility_ids: string[];
  unrelated_work_preserved: true;
};

export type IpDeadlineDependencyNode = {
  kind:
    | "trigger_event"
    | "rule_version"
    | "calendar_version"
    | "predecessor_deadline"
    | "extension"
    | "override";
  reference_id: string | null;
  label: string;
  detail: string | null;
  available: boolean;
};

export type IpDeadlineDependencies = {
  deadline_id: string;
  docket_id: string;
  state: string;
  result_on: string | null;
  certainty: string;
  is_critical: boolean;
  engine_version: string;
  source_version: string;
  rule_citation: string;
  explanation: string;
  nodes: IpDeadlineDependencyNode[];
  calculation_trace: Array<Record<string, unknown>>;
  unavailable_inputs: string[];
  superseded_chain: string[];
};

export type IpDocumentState =
  | "draft"
  | "review"
  | "approved"
  | "filed"
  | "served"
  | "accepted"
  | "rejected"
  | "superseded";

export type IpDocumentVersion = {
  id: string;
  version: number;
  original_filename: string;
  display_name: string;
  content_type: string | null;
  size_bytes: number;
  sha256_hex: string;
  processing_status: string;
  extracted_char_count: number;
  extraction_error: string | null;
  ocr_quality_score: number | null;
  low_ocr_quality: boolean;
  ai_eligible: boolean;
  state: IpDocumentState;
  uploaded_by_membership_id: string;
  locked_by_membership_id: string | null;
  locked_at: string | null;
  created_at: string;
};

export type IpDocument = {
  id: string;
  taxonomy_key: string;
  taxonomy_label: string;
  title: string;
  confidentiality: "internal" | "confidential" | "restricted";
  is_privileged: boolean;
  current_version: number;
  created_by_membership_id: string;
  created_at: string;
  updated_at: string;
  versions: IpDocumentVersion[];
  links: Array<{
    id: string;
    version_id: string | null;
    target_type: "docket" | "application" | "proceeding" | "event" | "deadline";
    target_id: string;
    created_by_membership_id: string;
    created_at: string;
  }>;
  /** Set once the document is retired: kept for history, never offered as evidence. */
  retirement?: IpDocumentRetirement | null;
  /**
   * History only: "retired", or "closed_record" when the document is listed
   * only because its record is closed. Either way it offers no state change,
   * new version or bulk selection; a closed record's document can still be retired.
   */
  read_only_reason?: "retired" | "closed_record" | null;
};

export type IpDocumentRetirement = {
  retired_at: string;
  retired_by_name: string;
  reason: string;
};

export type IpDocumentRetirementBlocker = {
  kind:
    | "recordal"
    | "foreign_associate_instruction"
    | "docket_event"
    | "title_interest"
    | "renewal_certificate"
    | "portal_publication"
    | "source_evidence";
  /** "restricted" when the record sits on a docket the viewer cannot open. */
  record_id: string;
  label: string;
  status: string | null;
  docket_id: string | null;
  docket_title: string | null;
  resolution: string;
  href: string | null;
};

export type IpDocumentRetirementPreview = {
  document_id: string;
  title: string;
  current_version: number;
  already_retired: boolean;
  may_retire: boolean;
  permission_reason: string | null;
  blockers: IpDocumentRetirementBlocker[];
  retirable: boolean;
};

export type IpDocumentUploadResult = {
  outcome: "created" | "duplicate_found";
  document: IpDocument | null;
  duplicate_candidates: Array<{
    document_id: string;
    version_id: string;
    display_name: string;
    sha256_hex: string;
    size_bytes: number;
    content_type: string | null;
    reuse_action: "link_existing_document";
  }>;
};

export type IpDocumentBulkItem = {
  document_id: string;
  expected_current_version: number;
  expected_taxonomy_key: string;
  taxonomy_key: string;
  naming: {
    client_code?: string | null;
    asset_type?: string | null;
    mark?: string | null;
    jurisdiction?: string | null;
    application_no?: string | null;
    proceeding_type?: string | null;
    proceeding_no?: string | null;
    document_type?: string | null;
    document_date?: string | null;
    version: number;
    extension?: string | null;
  };
};

export type IpDocumentBulkPreview = {
  preview_token: string;
  conflict_count: number;
  items: Array<{
    document_id: string;
    taxonomy_key: string;
    current_display_name: string;
    proposed_display_name: string;
    conflict_detected: boolean;
    warnings: string[];
  }>;
};

export type IpDocumentNamingPreview = {
  pattern: string;
  requested_name: string;
  resolved_name: string;
  conflict_detected: boolean;
  conflict_suffix: number | null;
  sanitized_components: string[];
  omitted_components: string[];
  warnings: string[];
  export_safe_name: string;
};

export type IpDocumentAliasImportResult = {
  dry_run: boolean;
  imported_count: number;
  unchanged_count: number;
  conflicts: Array<{
    alias: string;
    normalized_alias: string;
    existing_taxonomy_key: string;
    requested_taxonomy_key: string;
  }>;
};

export async function fetchIpDocuments(
  options: { includeHistory?: boolean } = {},
): Promise<{ items: IpDocument[]; total: number }> {
  return apiRequest(options.includeHistory ? "/api/ip/documents?include_history=true" : "/api/ip/documents");
}

export async function fetchIpDocument(documentId: string): Promise<IpDocument> {
  return apiRequest(`/api/ip/documents/${encodeURIComponent(documentId)}`);
}

/**
 * The docket's current documents: linked to the docket or to one of its events
 * or deadlines (what the recordal, Madrid and foreign-associate validators
 * accept). Retired documents appear only with includeHistory.
 */
export async function fetchIpDocumentsForDocket(
  docketId: string,
  options: { includeHistory?: boolean } = {},
): Promise<{ items: IpDocument[]; total: number }> {
  const history = options.includeHistory ? "&include_history=true" : "";
  return apiRequest(`/api/ip/documents?docket_id=${encodeURIComponent(docketId)}${history}`);
}

export async function fetchIpDocumentRetirement(documentId: string): Promise<IpDocumentRetirementPreview> {
  return apiRequest(`/api/ip/documents/${encodeURIComponent(documentId)}/retirement`);
}

export async function retireIpDocument(input: {
  documentId: string;
  expectedCurrentVersion: number;
  reason: string;
}): Promise<IpDocument> {
  return apiRequest(`/api/ip/documents/${encodeURIComponent(input.documentId)}/retire`, {
    method: "POST",
    body: { expected_current_version: input.expectedCurrentVersion, reason: input.reason },
  });
}

export type IpDocumentTaxonomy = {
  taxonomy_version: string;
  entries: Array<{ key: string; label: string; is_active: boolean; version: number }>;
};

export async function fetchIpDocumentTaxonomy(): Promise<IpDocumentTaxonomy> {
  return apiRequest("/api/ip/document-taxonomy");
}

/** Loads the CaseOps standard classifications (ip:taxonomy_admin only). Idempotent. */
export async function seedIpDocumentTaxonomy(): Promise<IpDocumentTaxonomy> {
  return apiRequest("/api/ip/document-taxonomy/seed", { method: "POST" });
}

export async function previewIpDocumentName(input: {
  assetType?: "Trademark" | "Patent";
  clientCode: string;
  mark: string;
  jurisdiction: string;
  applicationNo: string;
  proceedingType: string;
  proceedingNo: string;
  taxonomyKey: string;
  documentDate: string;
  version: number;
  extension: string;
  existingNames: string[];
}): Promise<IpDocumentNamingPreview> {
  return apiRequest("/api/ip/documents/naming-preview", {
    method: "POST",
    body: {
      client_code: input.clientCode || null,
      asset_type: input.assetType ?? "Trademark",
      mark: input.mark || null,
      jurisdiction: input.jurisdiction || null,
      application_no: input.applicationNo || null,
      proceeding_type: input.proceedingType || null,
      proceeding_no: input.proceedingNo || null,
      document_type: input.taxonomyKey,
      document_date: input.documentDate || null,
      version: input.version,
      extension: input.extension || null,
      existing_names: input.existingNames,
    },
  });
}

export async function uploadIpDocument(input: {
  assetType?: "Trademark" | "Patent";
  file: File;
  taxonomyKey: string;
  title: string;
  confidentiality: "internal" | "confidential" | "restricted";
  isPrivileged: boolean;
  clientCode: string;
  mark: string;
  jurisdiction: string;
  applicationNo: string;
  proceedingType: string;
  proceedingNo: string;
  documentDate: string;
  docketId: string;
}): Promise<IpDocumentUploadResult> {
  const body = new FormData();
  body.append("upload", input.file);
  body.append(
    "metadata_json",
    JSON.stringify({
      taxonomy_key: input.taxonomyKey,
      title: input.title || null,
      confidentiality: input.confidentiality,
      is_privileged: input.isPrivileged,
      client_code: input.clientCode || null,
      asset_type: input.assetType ?? "Trademark",
      mark: input.mark || null,
      jurisdiction: input.jurisdiction || null,
      application_no: input.applicationNo || null,
      proceeding_type: input.proceedingType || null,
      proceeding_no: input.proceedingNo || null,
      document_date: input.documentDate || null,
      links: [{ target_type: "docket", target_id: input.docketId }],
    }),
  );
  return apiRequest("/api/ip/documents/upload", { method: "POST", body });
}

export async function uploadIpDocumentVersion(input: {
  assetType?: "Trademark" | "Patent";
  documentId: string;
  expectedCurrentVersion: number;
  file: File;
  clientCode: string;
  mark: string;
  jurisdiction: string;
  applicationNo: string;
  proceedingType: string;
  proceedingNo: string;
  documentDate: string;
}): Promise<IpDocumentUploadResult> {
  const body = new FormData();
  body.append("upload", input.file);
  body.append(
    "metadata_json",
    JSON.stringify({
      expected_current_version: input.expectedCurrentVersion,
      client_code: input.clientCode || null,
      asset_type: input.assetType ?? "Trademark",
      mark: input.mark || null,
      jurisdiction: input.jurisdiction || null,
      application_no: input.applicationNo || null,
      proceeding_type: input.proceedingType || null,
      proceeding_no: input.proceedingNo || null,
      document_date: input.documentDate || null,
    }),
  );
  return apiRequest(
    `/api/ip/documents/${encodeURIComponent(input.documentId)}/new-version`,
    { method: "POST", body },
  );
}

export async function addIpDocumentLinks(input: {
  documentId: string;
  expectedCurrentVersion: number;
  docketId: string;
}): Promise<IpDocument> {
  return apiRequest(`/api/ip/documents/${encodeURIComponent(input.documentId)}/links`, {
    method: "POST",
    body: {
      expected_current_version: input.expectedCurrentVersion,
      links: [{ target_type: "docket", target_id: input.docketId }],
    },
  });
}

export async function transitionIpDocument(input: {
  documentId: string;
  version: number;
  expectedState: IpDocumentState;
  targetState: IpDocumentState;
}): Promise<IpDocument> {
  return apiRequest(
    `/api/ip/documents/${encodeURIComponent(input.documentId)}/versions/${input.version}/transition`,
    {
      method: "POST",
      body: {
        expected_current_version: input.version,
        expected_state: input.expectedState,
        target_state: input.targetState,
      },
    },
  );
}

export async function importIpDocumentAliases(input: {
  taxonomyKey: string;
  aliases: string[];
  dryRun: boolean;
}): Promise<IpDocumentAliasImportResult> {
  return apiRequest("/api/ip/document-taxonomy/import-aliases", {
    method: "POST",
    body: {
      dry_run: input.dryRun,
      entries: [{ taxonomy_key: input.taxonomyKey, aliases: input.aliases }],
    },
  });
}

export async function previewIpDocumentBulk(
  items: IpDocumentBulkItem[],
): Promise<IpDocumentBulkPreview> {
  return apiRequest("/api/ip/documents/bulk-preview", {
    method: "POST",
    body: { items },
  });
}

export async function applyIpDocumentBulk(input: {
  items: IpDocumentBulkItem[];
  previewToken: string;
}): Promise<{ items: IpDocument[]; total: number }> {
  return apiRequest("/api/ip/documents/bulk-apply", {
    method: "POST",
    body: { items: input.items, preview_token: input.previewToken },
  });
}

export async function fetchIpWorkspaceReadiness(): Promise<IpWorkspaceReadiness> {
  const data = await apiRequest<IpWorkspaceReadiness>("/api/ip/readiness");
  if (data.domains !== undefined) {
    const { ipDomainCatalogueSchema } = await import("@/lib/ip/domain-catalog");
    data.domains = ipDomainCatalogueSchema.parse({
      catalogue_version: "readiness", domains: data.domains,
    }).domains;
  }
  return data;
}

export async function saveIpWorkspaceConfiguration(input: {
  currentConfiguration?: IpWorkspaceConfiguration;
  expectedVersion: number | null;
  jurisdiction: string;
  office: string;
  timezone: string;
  holidayCalendarKey: string;
  escalationOwnerMembershipId: string;
  providerKey: string;
  acceptProviderTerms: boolean;
  renewalReminderCadenceDays?: number;
  renewalReminderDeliveryTime?: string;
}): Promise<IpWorkspaceConfigurationStatus> {
  const current = input.currentConfiguration;
  const jurisdiction = input.jurisdiction.trim();
  const office = input.office.trim();
  const providerKey = input.providerKey.trim();
  const sameProvider = current?.provider_keys_json[0] === providerKey;
  const providerKeys = sameProvider ? current.provider_keys_json : providerKey ? [providerKey] : [];
  const retainProviderConsent = sameProvider && Boolean(current.provider_terms_accepted_at);
  return apiRequest("/api/ip/workspace/configuration", {
    method: "PUT",
    body: {
      expected_version: input.expectedVersion,
      enabled_asset_types: current?.enabled_asset_types_json ?? ["trademark"],
      jurisdictions: current?.jurisdictions_json[0] === jurisdiction ? current.jurisdictions_json : [jurisdiction],
      offices: current?.offices_json[0] === office ? current.offices_json : [office],
      timezone: input.timezone.trim(),
      holiday_calendar_key: input.holidayCalendarKey.trim(),
      working_day_policy: current?.working_day_policy_json ?? { working_weekdays: [0, 1, 2, 3, 4] },
      // The server owns the document taxonomy version for new configurations;
      // an existing configuration keeps the value it already records.
      ...(current ? { document_taxonomy_version: current.document_taxonomy_version } : {}),
      event_catalog_version: current?.event_catalog_version ?? "ip-events-v1",
      deadline_rule_versions: current?.deadline_rule_versions_json ?? { [jurisdiction]: "2026.1" },
      notification_channels: current?.notification_channels_json ?? ["in_app"],
      critical_event_policy: current?.critical_event_policy_json ?? { escalation_after_minutes: 30 },
      escalation_owner_membership_id: input.escalationOwnerMembershipId.trim(),
      provider_keys: providerKeys,
      provider_terms_version: providerKeys.length ? sameProvider ? current.provider_terms_version : "2026.1" : null,
      accept_provider_terms: providerKeys.length > 0 && input.acceptProviderTerms && !retainProviderConsent,
      ...(input.renewalReminderCadenceDays !== undefined ? { renewal_reminder_cadence_days: input.renewalReminderCadenceDays } : {}),
      ...(input.renewalReminderDeliveryTime !== undefined ? { renewal_reminder_delivery_time: input.renewalReminderDeliveryTime } : {}),
    },
  });
}

export async function runIpWorkspaceTest(input: {
  version: number;
  testKind: IpWorkspaceTestResult["test_kind"];
  providerKey?: string | null;
}): Promise<IpWorkspaceTestResult> {
  return apiRequest("/api/ip/workspace/tests", {
    method: "POST",
    body: {
      expected_config_version: input.version,
      test_kind: input.testKind,
      provider_key: input.providerKey ?? null,
    },
  });
}

export async function enableIpWorkspace(input: {
  version: number;
  enabledAutomations: Array<
    "registry_sync" | "deadline_automation" | "notification_automation"
  >;
}): Promise<IpWorkspaceConfigurationStatus> {
  return apiRequest("/api/ip/workspace/enable", {
    method: "POST",
    body: {
      expected_config_version: input.version,
      enabled_automations: input.enabledAutomations,
    },
  });
}

function ipPortfolioParams(
  filters: IpPortfolioFilters,
  input?: { limit?: number; cursor?: string | null },
) {
  const params = new URLSearchParams();
  if (filters.query?.trim()) params.set("query", filters.query.trim());
  if (filters.matter_id) params.set("matter_id", filters.matter_id);
  for (const key of [
    "asset_kind",
    "client",
    "proprietor",
    "responsible_membership_id",
    "team_id",
    "jurisdiction",
    "office",
    "filing_phase",
    "docket_status",
    "deadline_state",
    "registry_sync_state",
    "renewal_tracker_state",
  ] as const) {
    for (const value of filters[key] ?? []) params.append(key, value);
  }
  for (const value of filters.nice_class ?? []) params.append("nice_class", String(value));
  for (const key of ["application_date_from", "application_date_to", "renewal_due_from", "renewal_due_to"] as const) {
    if (filters[key]) params.set(key, filters[key]);
  }
  if (filters.opposition_only) params.set("opposition_only", "true");
  if (filters.include_inactive) params.set("include_inactive", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  if (input?.cursor) params.set("cursor", input.cursor);
  return params;
}

export async function fetchIpPortfolio(
  filters: IpPortfolioFilters,
  input?: { limit?: number; cursor?: string | null },
): Promise<IpPortfolioResponse> {
  const params = ipPortfolioParams(filters, input);
  return apiRequest(`/api/ip/portfolio?${params.toString()}`);
}

export async function fetchIpRenewalTracker(input: {
  category?: IpRenewalTrackerCategory;
  query?: string | null;
  limit?: number;
  cursor?: string | null;
  horizonDays?: number;
  application_date_from?: string | null;
  application_date_to?: string | null;
  renewal_due_from?: string | null;
  renewal_due_to?: string | null;
} = {}, options?: { signal?: AbortSignal }): Promise<IpRenewalTrackerResponse> {
  const params = new URLSearchParams();
  if (input.category) params.set("category", input.category);
  if (input.query?.trim()) params.set("query", input.query.trim());
  if (input.limit) params.set("limit", String(input.limit));
  if (input.cursor) params.set("cursor", input.cursor);
  if (input.horizonDays) params.set("horizon_days", String(input.horizonDays));
  for (const key of ["application_date_from", "application_date_to", "renewal_due_from", "renewal_due_to"] as const) {
    if (input[key]) params.set(key, input[key]);
  }
  return apiRequest(`/api/ip/portfolio/renewal-tracker?${params.toString()}`, { signal: options?.signal });
}

export async function updateIpPortfolioDates(docketId: string, payload: IpPortfolioDatesUpdate): Promise<IpPortfolioDatesResponse> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/portfolio-dates`, {
    method: "PATCH",
    body: payload,
  });
}

export async function fetchIpPortfolioFamilies(
  filters: IpPortfolioFilters,
  input: {
    grouping: "mark" | "client";
    limit?: number;
    cursor?: string | null;
  },
): Promise<IpPortfolioFamilyResponse> {
  const params = ipPortfolioParams(filters, input);
  params.set("grouping", input.grouping);
  return apiRequest(`/api/ip/portfolio/families?${params.toString()}`);
}

export async function listIpPortfolioSavedViews(): Promise<{
  views: IpPortfolioSavedView[];
}> {
  return apiRequest("/api/ip/portfolio/views");
}

export async function createIpPortfolioSavedView(input: {
  name: string;
  filters: IpPortfolioFilters;
  columns: string[];
  isDefault?: boolean;
  scope?: "personal" | "team";
  teamId?: string | null;
}): Promise<IpPortfolioSavedView> {
  return apiRequest("/api/ip/portfolio/views", {
    method: "POST",
    body: {
      name: input.name,
      filters: input.filters,
      columns: input.columns,
      is_default: input.isDefault ?? false,
      scope: input.scope ?? "personal",
      team_id: input.teamId ?? null,
    },
  });
}

export async function updateIpPortfolioSavedView(input: {
  id: string;
  name: string;
  filters: IpPortfolioFilters;
  columns: string[];
  isDefault: boolean;
  expectedVersion: number;
  scope?: "personal" | "team";
  teamId?: string | null;
}): Promise<IpPortfolioSavedView> {
  return apiRequest(`/api/ip/portfolio/views/${encodeURIComponent(input.id)}`, {
    method: "PUT",
    body: {
      name: input.name,
      filters: input.filters,
      columns: input.columns,
      is_default: input.isDefault,
      expected_version: input.expectedVersion,
      scope: input.scope ?? "personal",
      team_id: input.teamId ?? null,
    },
  });
}

export async function deleteIpPortfolioSavedView(id: string): Promise<void> {
  return apiRequest(`/api/ip/portfolio/views/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function createIpPortfolioExport(input: {
  filters: IpPortfolioFilters;
  columns: string[];
  rowLimit?: number;
  previewToken: string;
}): Promise<IpPortfolioExportJob> {
  return apiRequest("/api/ip/portfolio/exports", {
    method: "POST",
    body: {
      format: "csv",
      filters: input.filters,
      columns: input.columns,
      row_limit: input.rowLimit ?? 10000,
      preview_token: input.previewToken,
    },
  });
}

export async function previewIpPortfolioExport(input: {
  filters: IpPortfolioFilters;
  columns: string[];
  rowLimit?: number;
}): Promise<IpPortfolioExportPreview> {
  return apiRequest("/api/ip/portfolio/exports/preview", {
    method: "POST",
    body: {
      format: "csv",
      filters: input.filters,
      columns: input.columns,
      row_limit: input.rowLimit ?? 10000,
    },
  });
}

export async function listIpPortfolioExports(): Promise<{
  jobs: IpPortfolioExportJob[];
}> {
  return apiRequest("/api/ip/portfolio/exports");
}

export async function getIpPortfolioExport(id: string): Promise<IpPortfolioExportJob> {
  return apiRequest(`/api/ip/portfolio/exports/${encodeURIComponent(id)}`);
}

export async function retryIpPortfolioExport(id: string): Promise<IpPortfolioExportJob> {
  return apiRequest(`/api/ip/portfolio/exports/${encodeURIComponent(id)}/retry`, {
    method: "POST",
  });
}

export async function downloadIpPortfolioExport(id: string): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `/api/ip/portfolio/exports/${encodeURIComponent(id)}/download`,
  );
  return blob;
}

export async function uploadIpPortfolioImport(file: File): Promise<IpImportPreview> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest("/api/ip/imports/upload", { method: "POST", body });
}

export async function listIpPortfolioImports(): Promise<{ jobs: IpImportJob[] }> {
  return apiRequest("/api/ip/imports/history");
}

export async function getIpPortfolioImport(id: string): Promise<IpImportPreview> {
  return apiRequest(`/api/ip/imports/${encodeURIComponent(id)}`);
}

export async function revalidateIpPortfolioImport(id: string): Promise<IpImportPreview> {
  return apiRequest(`/api/ip/imports/${encodeURIComponent(id)}/revalidate`, {
    method: "POST",
  });
}

export async function reconcileIpPortfolioImport(input: {
  jobId: string;
  expectedJobVersion: number;
  decisions: Array<{
    rowId: string;
    decision: "create_separate" | "link_existing" | "skip";
    targetDocketId?: string | null;
  }>;
}): Promise<IpImportPreview> {
  return apiRequest(`/api/ip/imports/${encodeURIComponent(input.jobId)}/reconcile`, {
    method: "POST",
    body: {
      expected_job_version: input.expectedJobVersion,
      decisions: input.decisions.map((decision) => ({
        row_id: decision.rowId,
        decision: decision.decision,
        target_docket_id: decision.targetDocketId ?? null,
      })),
    },
  });
}

export async function commitIpPortfolioImport(input: {
  jobId: string;
  previewToken: string;
  idempotencyKey: string;
  onProgress?: (result: IpImportPreview) => void;
}): Promise<IpImportPreview & { replayed: boolean }> {
  const result = await apiRequest<IpImportPreview & { replayed: boolean }>(`/api/ip/imports/${encodeURIComponent(input.jobId)}/commit`, {
    method: "POST",
    body: {
      preview_token: input.previewToken,
      idempotency_key: input.idempotencyKey,
    },
  });
  return finishSuccessfulIpImportBatches(input.jobId, result, input.onProgress);
}

async function finishSuccessfulIpImportBatches(
  jobId: string,
  result: IpImportPreview & { replayed: boolean },
  onProgress?: (result: IpImportPreview) => void,
): Promise<IpImportPreview & { replayed: boolean }> {
  const sourceHash = result.job.source_sha256;
  const batchSize = result.job.commit_batch_size;
  if (result.job.status === "staged"
    && (!Number.isInteger(batchSize) || !batchSize || batchSize < 1 || batchSize > 50)) {
    throw new Error("Import progress has no valid server batch limit. Reload its history.");
  }
  let remainingRequests = result.job.status === "staged"
    ? Math.ceil(result.job.total_rows / batchSize!) : 0;
  if (!Number.isFinite(remainingRequests) || remainingRequests > 20) {
    throw new Error("Import progress has no valid server batch limit. Reload its history.");
  }
  while (true) {
    if (result.job.id !== jobId || result.job.source_sha256 !== sourceHash) {
      throw new Error("Import identity changed. Reload its history before continuing.");
    }
    if (!["staged", "committed", "committed_with_errors"].includes(result.job.status)
      || result.rows.length !== result.job.total_rows) {
      throw new Error("Import progress has an invalid state or inventory. Reload its history.");
    }
    const pending = result.rows.filter(row => row.commit_status === "pending").length;
    if (result.job.status !== "staged") {
      if (pending) {
        throw new Error("Import still has pending rows. Reload its durable history.");
      }
      onProgress?.(result);
      return result;
    }
    if (!pending || remainingRequests-- <= 0) {
      throw new Error("Import progress is incomplete. Reload its durable history.");
    }
    onProgress?.(result);
    const version = result.job.version;
    // Continue only an acknowledged successful batch. A failed call throws;
    // there is no transport retry or locally reconstructed claim key.
    const next = await apiRequest<IpImportPreview & { replayed: boolean }>(
      `/api/ip/imports/${encodeURIComponent(jobId)}/resume`, {
        method: "POST", body: { expected_job_version: version, preview_token: result.job.preview_token },
      },
    );
    if (next.job.version <= version
      || next.rows.filter(row => row.commit_status === "pending").length >= pending) {
      throw new Error("Import made no acknowledged progress. Reload its history.");
    }
    result = next;
  }
}

export async function resumeIpPortfolioImport(input: {
  jobId: string;
  expectedJobVersion: number;
  previewToken: string | null;
  onProgress?: (result: IpImportPreview) => void;
}): Promise<IpImportPreview & { replayed: boolean }> {
  const result = await apiRequest<IpImportPreview & { replayed: boolean }>(`/api/ip/imports/${encodeURIComponent(input.jobId)}/resume`, {
    method: "POST",
    body: {
      expected_job_version: input.expectedJobVersion,
      preview_token: input.previewToken,
    },
  });
  return finishSuccessfulIpImportBatches(input.jobId, result, input.onProgress);
}

export async function downloadIpPortfolioImportErrors(id: string): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `/api/ip/imports/${encodeURIComponent(id)}/errors`,
  );
  return blob;
}

export async function listBulkImportJobs(
  domain?: BulkImportDomain,
  limit = 50,
): Promise<BulkImportHistory> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (domain) params.set("domain", domain);
  return apiRequest(`/api/imports/history?${params.toString()}`);
}

export async function getBulkImportManifest(
  domain: BulkImportDomain,
  jobId: string,
): Promise<BulkImportManifest> {
  return apiRequest(
    `/api/imports/${encodeURIComponent(domain)}/${encodeURIComponent(jobId)}/manifest`,
  );
}

export async function downloadBulkImportErrors(
  domain: BulkImportDomain,
  jobId: string,
): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `/api/imports/${encodeURIComponent(domain)}/${encodeURIComponent(jobId)}/errors`,
  );
  return blob;
}

export type IpDocketListPage = {
  dockets: IpDocket[];
  count: number;
  has_more: boolean;
  /** Keyset position of the next page; null on the last page. */
  next_cursor?: string | null;
  /** Visible dockets matching the query across every page. */
  total_count?: number | null;
};

export type IpDocketListParams = {
  /** Case-insensitive docket title, mark, or identifier. */
  query?: string;
  /** The previous page's `next_cursor`. */
  cursor?: string | null;
  /** Page size, 1-200 (server default 100). */
  limit?: number;
  /** Narrow the trademark record types listed; counts and pages follow. */
  recordTypes?: readonly IpTrademarkDocketRecordType[];
  signal?: AbortSignal;
};

export type IpTrademarkDocketRecordType =
  | "trademark"
  | "international_registration"
  | "international_designation";

/**
 * One page of visible active trademark dockets, most recently updated first.
 * With no argument (including as a bare React Query `queryFn`) this is the
 * original first page of 100; pass `query` and `cursor` to search and page.
 */
export async function fetchIpDockets(params: IpDocketListParams = {}): Promise<IpDocketListPage> {
  const search = new URLSearchParams();
  const query = typeof params.query === "string" ? params.query.trim() : "";
  if (query) search.set("query", query);
  if (typeof params.cursor === "string" && params.cursor) search.set("cursor", params.cursor);
  if (typeof params.limit === "number") search.set("limit", String(params.limit));
  for (const recordType of params.recordTypes ?? []) search.append("record_type", recordType);
  const suffix = search.toString();
  return apiRequest(`/api/ip/dockets${suffix ? `?${suffix}` : ""}`, { signal: params.signal });
}

/**
 * Every visible trademark docket, following the keyset cursor to the last
 * page. For whole-portfolio checks (a relationship cycle can run through any
 * docket); pickers page with IpDocketPicker instead.
 */
export async function fetchEveryIpDocket(options?: { signal?: AbortSignal }): Promise<IpDocket[]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const rows = new Map<string, IpDocket>();
    let total = 0;
    let cursor: string | null = null;
    do {
      const page: IpDocketListPage = await fetchIpDockets({ cursor, limit: 200, signal: options?.signal });
      total = page.total_count ?? total;
      for (const docket of page.dockets) rows.set(docket.id, docket);
      cursor = page.has_more ? page.next_cursor ?? null : null;
    } while (cursor);
    if (rows.size >= total) return [...rows.values()];
  }
  throw new Error("The docket list changed while it was loading. Try again to check every docket.");
}

export async function fetchIpDocket(docketId: string): Promise<IpDocket> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}`);
}

export async function updateIpPortfolioRenewalDate(input: {
  docketId: string; expectedCurrentVersion: number; renewalDueDate: string | null; reason: string;
}): Promise<IpDocket> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/portfolio-renewal-date`, {
    method: "PATCH",
    body: { expected_current_version: input.expectedCurrentVersion,
      renewal_due_date: input.renewalDueDate, reason: input.reason },
  });
}

export type IpForeignAssociateStatus =
  | "draft"
  | "approved"
  | "dispatched"
  | "acknowledged"
  | "in_progress"
  | "filing_reported"
  | "evidence_verified"
  | "invoiced"
  | "completed"
  | "refused"
  | "superseded"
  | "cancelled";

export type IpForeignAssociateTransactionKind =
  | "approve"
  | "dispatch"
  | "acknowledge"
  | "record_query"
  | "approve_substantive_response"
  | "approve_fee_change"
  | "report_filing"
  | "verify_filing_evidence"
  | "link_invoice"
  | "complete"
  | "refuse"
  | "cancel"
  | "reassign";

export type IpForeignAssociateInstruction = {
  id: string;
  company_id: string;
  docket_id: string;
  instruction_thread_key: string;
  instruction_version: number;
  row_version: number;
  supersedes_instruction_id: string | null;
  source_client_instruction_id: string | null;
  client_authority_reference: string | null;
  target_jurisdiction: string;
  outside_counsel_id: string;
  assignment_id: string | null;
  responsible_membership_id: string;
  scope_json: {
    source_kind?: "application" | "search";
    source_reference?: string;
    filing_kind?: string;
    scoped_fields?: Record<string, unknown>;
  };
  selected_document_refs_json: string[];
  privileged_document_refs_json: string[];
  estimate_cost_item_id: string;
  estimate_terms_json: Record<string, unknown>;
  budget_policy_reference: string;
  approved_by_membership_id: string | null;
  approved_at: string | null;
  privileged_approved_by_membership_id: string | null;
  privileged_approved_at: string | null;
  dispatch_communication_id: string | null;
  external_dispatch_reference: string | null;
  external_delivery_reference: string | null;
  external_delivered_at: string | null;
  dispatched_at: string | null;
  acknowledged_at: string | null;
  acknowledgement_reference: string | null;
  response_due_at: string | null;
  filing_identifier: string | null;
  filing_reported_at: string | null;
  filing_evidence_refs_json: string[];
  filing_verified_at: string | null;
  actual_cost_item_id: string | null;
  spend_record_id: string | null;
  status: IpForeignAssociateStatus;
  created_by_membership_id: string;
  updated_by_membership_id: string;
  created_at: string;
  updated_at: string;
};

export type IpForeignAssociateReminder = {
  id: string;
  recipient_membership_id: string | null;
  event_type: string;
  channel: string;
  status: string;
  scheduled_for: string | null;
  delivered_at: string | null;
  critical: boolean;
};

export type IpForeignAssociateWorkspace = {
  instruction: IpForeignAssociateInstruction;
  docket: IpDocket;
  documents: IpDocument[];
  transactions: IpDocketEvent[];
  associate_name: string;
  delivery_status: string;
  delivered_at: string | null;
  acknowledgement_status: "outstanding" | "received";
  filing_evidence_status: "not_reported" | "reported_unverified" | "verified";
  invoice_status: string | null;
  response_overdue: boolean;
  reminders: IpForeignAssociateReminder[];
};

export type IpPortalClientInstruction = {
  id: string;
  docket_id: string;
  docket_title: string;
  publication_id: string;
  instruction_version: number;
  row_version: number;
  instruction_kind: string;
  decision: string;
  status: string;
  note: string;
  submitted_by: string;
  received_at: string;
  acknowledged_at: string | null;
  acknowledgement_reason: string | null;
  resulting_event_id: string | null;
  updated_at: string;
};

export type IpOffsetPage<TItem> = { items: TItem[]; total: number; limit: number; offset: number };

/** Rows per request of an offset-paged IP list; pages read older rows with Load more. */
export const IP_LIST_PAGE_SIZE = 100;

/**
 * One page of an offset-paged IP list, newest change first. Reading every page
 * before rendering made a tenant's whole history load up front: on the retained
 * production QA tenant the Madrid and foreign-associate pages had not rendered
 * after 25 s (prod-verify 41428563260). Pages show the newest rows and read
 * older ones on request, so every row stays reachable and no load is unbounded.
 */
function fetchIpOffsetPage<TItem>(
  path: string,
  query: URLSearchParams,
  offset: number,
  signal?: AbortSignal,
): Promise<IpOffsetPage<TItem>> {
  const params = new URLSearchParams(query);
  params.set("limit", String(IP_LIST_PAGE_SIZE));
  params.set("offset", String(offset));
  return apiRequest<IpOffsetPage<TItem>>(`${path}?${params.toString()}`, { signal });
}

/** The next offset to read, or undefined once the server's total is reached. */
export function nextIpListOffset(page: IpOffsetPage<unknown>): number | undefined {
  const next = page.offset + page.items.length;
  return page.items.length && next < page.total ? next : undefined;
}

/**
 * The rows of every page read so far, first occurrence kept. A record updated
 * between two reads moves to page one and would otherwise appear twice.
 */
export function ipListRows<TItem extends { id: string }>(
  pages: readonly IpOffsetPage<TItem>[] | undefined,
): TItem[] {
  const rows = new Map<string, TItem>();
  for (const page of pages ?? []) {
    for (const item of page.items) if (!rows.has(item.id)) rows.set(item.id, item);
  }
  return [...rows.values()];
}

export async function fetchIpForeignAssociateInstructions(input?: {
  docketId?: string | null;
  status?: IpForeignAssociateStatus | null;
  outstandingResponse?: boolean | null;
  missingFilingEvidence?: boolean | null;
}, options?: { signal?: AbortSignal; offset?: number }): Promise<IpOffsetPage<IpForeignAssociateInstruction>> {
  const query = new URLSearchParams();
  if (input?.docketId) query.set("docket_id", input.docketId);
  if (input?.status) query.set("status", input.status);
  if (input?.outstandingResponse !== undefined && input.outstandingResponse !== null) {
    query.set("outstanding_response", String(input.outstandingResponse));
  }
  if (input?.missingFilingEvidence !== undefined && input.missingFilingEvidence !== null) {
    query.set("missing_filing_evidence", String(input.missingFilingEvidence));
  }
  return fetchIpOffsetPage("/api/ip/foreign-associate-instructions", query, options?.offset ?? 0, options?.signal);
}

export async function fetchIpForeignAssociateWorkspace(
  instructionId: string,
): Promise<IpForeignAssociateWorkspace> {
  return apiRequest(
    `/api/ip/foreign-associate-instructions/${encodeURIComponent(instructionId)}/workspace`,
  );
}

export async function fetchIpPortalClientInstructions(): Promise<{
  instructions: IpPortalClientInstruction[];
}> {
  return apiRequest("/api/ip/portal/client-instructions");
}

export type IpForeignAssociateCreateBlocker = {
  code:
    | "no_panel_associate"
    | "no_associate_for_jurisdiction"
    | "no_assignment_for_matter"
    | "no_active_estimate"
    | "no_linked_documents";
  field: "outside_counsel_id" | "assignment_id" | "estimate_cost_item_id" | "selected_document_refs";
  message: string;
  action_label?: string | null;
  href?: string | null;
};

/** Everything POST /foreign-associate-instructions accepts for one docket
 * (BUG-009/010/011/013), filtered by the create validator's own predicates. */
export type IpForeignAssociateCreateOptions = {
  docket_id: string;
  docket_title: string;
  lifecycle_version: number;
  matter_id: string | null;
  matter_title: string | null;
  /** Canonical code (ISO 3166-1 alpha-2, or EM / WO / EP), a legacy
   * instruction's stored free-text target unchanged, or null. */
  target_jurisdiction: string | null;
  jurisdictions: Array<{ code: string; name: string; associate_count: number }>;
  panel_associate_count: number;
  associates: Array<{
    id: string;
    name: string;
    firm_city: string | null;
    primary_contact_name: string | null;
    primary_contact_email: string | null;
    panel_status: string;
    filing_jurisdictions: string[];
  }>;
  assignment_required: boolean;
  assignments: Array<{
    id: string;
    counsel_id: string;
    counsel_name: string;
    role_summary: string | null;
    status: string;
    currency: string;
    budget_amount_minor: number;
    compatible_estimate_ids: string[];
  }>;
  unbudgeted_assignment_count: number;
  estimates: Array<{
    id: string;
    description: string;
    amount_minor: number | null;
    amount_withheld: boolean;
    currency: string;
    evidence_reference: string;
    created_at: string;
  }>;
  client_instructions: Array<{
    id: string;
    submitted_by: string;
    instruction_kind: string;
    instruction_version: number;
    received_at: string;
  }>;
  documents: Array<{ id: string; title: string; is_privileged: boolean }>;
  can_record_estimate: boolean;
  /** outside_counsel:manage: may add panel counsel and Matter assignments. */
  can_manage_counsel: boolean;
  blockers: IpForeignAssociateCreateBlocker[];
};

export async function fetchIpForeignAssociateCreateOptions(input: {
  docketId: string;
  targetJurisdiction?: string | null;
}): Promise<IpForeignAssociateCreateOptions> {
  const query = new URLSearchParams({ docket_id: input.docketId });
  if (input.targetJurisdiction) query.set("target_jurisdiction", input.targetJurisdiction);
  return apiRequest(`/api/ip/foreign-associate-instructions/create-options?${query.toString()}`);
}

export async function createIpForeignAssociateInstruction(input: {
  docketId: string;
  expectedLifecycleVersion: number;
  instructionThreadKey: string;
  sourceClientInstructionId?: string | null;
  clientAuthorityReference?: string | null;
  targetJurisdiction: string;
  outsideCounselId: string;
  assignmentId?: string | null;
  responsibleMembershipId: string;
  sourceKind: "application" | "search";
  sourceReference: string;
  filingKind: string;
  scopedFields: Record<string, unknown>;
  selectedDocumentRefs: string[];
  includePrivilegedDocuments: boolean;
  estimateCostItemId: string;
  estimateTerms: Record<string, unknown>;
  budgetPolicyReference: string;
  responseDueAt?: string | null;
  reason: string;
}): Promise<IpForeignAssociateInstruction> {
  return apiRequest("/api/ip/foreign-associate-instructions", {
    method: "POST",
    body: {
      docket_id: input.docketId,
      expected_lifecycle_version: input.expectedLifecycleVersion,
      instruction_thread_key: input.instructionThreadKey,
      source_client_instruction_id: input.sourceClientInstructionId ?? null,
      client_authority_reference: input.clientAuthorityReference ?? null,
      target_jurisdiction: input.targetJurisdiction,
      outside_counsel_id: input.outsideCounselId,
      assignment_id: input.assignmentId ?? null,
      responsible_membership_id: input.responsibleMembershipId,
      scope: {
        source_kind: input.sourceKind,
        source_reference: input.sourceReference,
        filing_kind: input.filingKind,
        scoped_fields: input.scopedFields,
      },
      selected_document_refs: input.selectedDocumentRefs,
      include_privileged_documents: input.includePrivilegedDocuments,
      estimate_cost_item_id: input.estimateCostItemId,
      estimate_terms: input.estimateTerms,
      budget_policy_reference: input.budgetPolicyReference,
      response_due_at: input.responseDueAt ?? null,
      reason: input.reason,
    },
  });
}

export async function recordIpForeignAssociateTransaction(input: {
  instructionId: string;
  expectedVersion: number;
  expectedLifecycleVersion: number;
  transactionKind: IpForeignAssociateTransactionKind;
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  evidenceRefs?: string[];
  documentRefs?: string[];
  deadlineRefs?: string[];
  dispatchCommunicationId?: string | null;
  externalDispatchReference?: string | null;
  externalDeliveryReference?: string | null;
  externalDeliveredAt?: string | null;
  acknowledgementReference?: string | null;
  replacementEstimateCostItemId?: string | null;
  replacementEstimateTerms?: Record<string, unknown> | null;
  filingIdentifier?: string | null;
  actualCostItemId?: string | null;
  spendRecordId?: string | null;
  replacementOutsideCounselId?: string | null;
  replacementAssignmentId?: string | null;
  replacementResponseDueAt?: string | null;
  details?: Record<string, unknown>;
}): Promise<{
  instruction: IpForeignAssociateInstruction;
  event: IpDocketEvent;
  successor: IpForeignAssociateInstruction | null;
}> {
  return apiRequest(
    `/api/ip/foreign-associate-instructions/${encodeURIComponent(input.instructionId)}/transactions`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        expected_lifecycle_version: input.expectedLifecycleVersion,
        transaction_kind: input.transactionKind,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
        deadline_refs: input.deadlineRefs ?? [],
        dispatch_communication_id: input.dispatchCommunicationId ?? null,
        external_dispatch_reference: input.externalDispatchReference ?? null,
        external_delivery_reference: input.externalDeliveryReference ?? null,
        external_delivered_at: input.externalDeliveredAt ?? null,
        acknowledgement_reference: input.acknowledgementReference ?? null,
        replacement_estimate_cost_item_id: input.replacementEstimateCostItemId ?? null,
        replacement_estimate_terms: input.replacementEstimateTerms ?? null,
        filing_identifier: input.filingIdentifier ?? null,
        actual_cost_item_id: input.actualCostItemId ?? null,
        spend_record_id: input.spendRecordId ?? null,
        replacement_outside_counsel_id: input.replacementOutsideCounselId ?? null,
        replacement_assignment_id: input.replacementAssignmentId ?? null,
        replacement_response_due_at: input.replacementResponseDueAt ?? null,
        details: input.details ?? {},
      },
    },
  );
}

export async function scheduleIpForeignAssociateReminders(input: {
  instruction: IpForeignAssociateInstruction;
  expectedLifecycleVersion: number;
  reminderOffsetsHours: number[];
  channels: Array<"in_app" | "email">;
  escalationAfterHours: number;
  escalationMembershipId?: string | null;
}): Promise<{
  instruction_id: string;
  created_count: number;
  existing_count: number;
  reminders: IpForeignAssociateReminder[];
}> {
  return apiRequest(
    `/api/ip/foreign-associate-instructions/${encodeURIComponent(input.instruction.id)}/reminders`,
    {
      method: "POST",
      body: {
        expected_version: input.instruction.row_version,
        expected_lifecycle_version: input.expectedLifecycleVersion,
        reminder_offsets_hours: input.reminderOffsetsHours,
        channels: input.channels,
        escalation_after_hours: input.escalationAfterHours,
        escalation_membership_id: input.escalationMembershipId ?? null,
      },
    },
  );
}

export async function fetchIpRecordals(input?: {
  docketId?: string | null;
  recordalType?: IpRecordalType | null;
  status?: IpRecordalStatus | null;
}, options?: { signal?: AbortSignal; offset?: number }): Promise<IpOffsetPage<IpRecordalListItem>> {
  const query = new URLSearchParams();
  if (input?.docketId) query.set("docket_id", input.docketId);
  if (input?.recordalType) query.set("recordal_type", input.recordalType);
  if (input?.status) query.set("status", input.status);
  return fetchIpOffsetPage("/api/ip/recordals", query, options?.offset ?? 0, options?.signal);
}

export async function fetchIpRecordalWorkspace(
  recordalId: string,
): Promise<IpRecordalWorkspace> {
  return apiRequest(`/api/ip/recordals/${encodeURIComponent(recordalId)}/workspace`);
}

/**
 * Documents a recordal on this docket may cite, from the same predicate the
 * create validator applies (linked to the docket or one of its events or
 * deadlines, and readable by the viewer). `truncated` means more exist.
 */
export type IpRecordalInstrumentOptions = {
  docket_id: string;
  items: IpDocument[];
  truncated: boolean;
};

export async function fetchIpRecordalInstruments(
  docketId: string,
  signal?: AbortSignal,
): Promise<IpRecordalInstrumentOptions> {
  const query = new URLSearchParams({ docket_id: docketId });
  return apiRequest(`/api/ip/recordals/instruments?${query.toString()}`, { signal });
}

export async function createIpRecordal(input: {
  docketId: string;
  expectedLifecycleVersion: number;
  responsibleMembershipId: string;
  reason: string;
  recordalType: IpRecordalType;
  legalBasis: string;
  formCode: string;
  parties: IpRecordalParty[];
  executedOn?: string | null;
  effectiveOn?: string | null;
  affectedRegistrationRefs: string[];
  affectedClasses: number[];
  scopeKind: "whole_right" | "partial";
  scopeDetails: Record<string, unknown>;
  supportingInstrumentRefs: string[];
  feeCostItemRefs: string[];
  deadlineRuleKey?: string | null;
}): Promise<IpRecordal> {
  return apiRequest("/api/ip/recordals", {
    method: "POST",
    body: {
      docket_id: input.docketId,
      expected_lifecycle_version: input.expectedLifecycleVersion,
      responsible_membership_id: input.responsibleMembershipId,
      reason: input.reason,
      recordal_type: input.recordalType,
      legal_basis: input.legalBasis,
      form_code: input.formCode,
      parties: input.parties,
      executed_on: input.executedOn ?? null,
      effective_on: input.effectiveOn ?? null,
      affected_registration_refs: input.affectedRegistrationRefs,
      affected_classes: input.affectedClasses,
      scope_kind: input.scopeKind,
      scope_details: input.scopeDetails,
      supporting_instrument_refs: input.supportingInstrumentRefs,
      fee_cost_item_refs: input.feeCostItemRefs,
      deadline_rule_key: input.deadlineRuleKey ?? null,
    },
  });
}

export async function recordIpRecordalTransaction(input: {
  recordalId: string;
  expectedVersion: number;
  expectedLifecycleVersion: number;
  transactionKind: IpRecordalTransactionKind;
  /** Null records the transaction at the server's current time. */
  effectiveAt: string | null;
  responsibleMembershipId: string;
  reason: string;
  sourceUrl?: string | null;
  sourceReference?: string | null;
  evidenceRefs: string[];
  documentRefs: string[];
  deadlineRefs: string[];
  costItemRefs: string[];
  registrySnapshotId?: string | null;
  registryRecordedOn?: string | null;
  details?: Record<string, unknown>;
}): Promise<{
  recordal: IpRecordal;
  event: IpDocketEvent;
  projected_title_interests: IpTitleInterest[];
  registry_projection_applied: boolean;
}> {
  return apiRequest(
    `/api/ip/recordals/${encodeURIComponent(input.recordalId)}/transactions`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        expected_lifecycle_version: input.expectedLifecycleVersion,
        transaction_kind: input.transactionKind,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        source_url: input.sourceUrl ?? null,
        source_reference: input.sourceReference ?? null,
        evidence_refs: input.evidenceRefs,
        document_refs: input.documentRefs,
        deadline_refs: input.deadlineRefs,
        cost_item_refs: input.costItemRefs,
        registry_snapshot_id: input.registrySnapshotId ?? null,
        registry_recorded_on: input.registryRecordedOn ?? null,
        details: input.details ?? {},
      },
    },
  );
}

export async function fetchMadridRecords(input?: {
  recordKind?: MadridRecord["record_kind"];
  parentRegistrationId?: string;
}, options?: { signal?: AbortSignal; offset?: number }): Promise<IpOffsetPage<MadridRecord>> {
  const params = new URLSearchParams();
  if (input?.recordKind) params.set("record_kind", input.recordKind);
  if (input?.parentRegistrationId) {
    params.set("parent_registration_id", input.parentRegistrationId);
  }
  return fetchIpOffsetPage("/api/ip/international-registrations", params, options?.offset ?? 0, options?.signal);
}

export async function createMadridRecord(input: {
  recordKind: MadridRecord["record_kind"];
  direction: MadridRecord["direction"];
  parentRegistrationId?: string | null;
  basicApplicationId?: string | null;
  docketTitle: string;
  restricted?: boolean;
  internationalApplicationNumber?: string | null;
  irNumber?: string | null;
  wipoReference: string;
  holderName: string;
  markName: string;
  officeOfOrigin?: string | null;
  designatedMemberCode?: string | null;
  designatedOffice?: string | null;
  jurisdiction?: string | null;
  designationKind?: "original" | "subsequent" | null;
  classes: number[];
  goodsServices: Record<string, string>;
  formKind?: string | null;
  wipoStatus?: string | null;
  nationalStatus?: string | null;
  localAgentName?: string | null;
  sourceUrl: string;
  sourceReference: string;
  sourceRetrievedAt: string;
  applicationDate?: string | null;
  internationalRegistrationDate?: string | null;
  designationEffectiveDate?: string | null;
  notificationDate?: string | null;
  publicationDate?: string | null;
  dependencyEndDate?: string | null;
  renewalDueDate?: string | null;
}): Promise<MadridRecord> {
  return apiRequest("/api/ip/international-registrations", {
    method: "POST",
    body: {
      docket_title: input.docketTitle,
      restricted: input.restricted ?? false,
      record_kind: input.recordKind,
      direction: input.direction,
      parent_registration_id: input.parentRegistrationId ?? null,
      basic_application_id: input.basicApplicationId ?? null,
      international_application_number: input.internationalApplicationNumber ?? null,
      ir_number: input.irNumber ?? null,
      wipo_reference: input.wipoReference,
      holder_name: input.holderName,
      mark_name: input.markName,
      office_of_origin: input.officeOfOrigin ?? null,
      designated_member_code: input.designatedMemberCode ?? null,
      designated_office: input.designatedOffice ?? null,
      jurisdiction: input.jurisdiction ?? null,
      designation_kind: input.designationKind ?? null,
      classes: input.classes,
      goods_services: input.goodsServices,
      priority_claims: [],
      form_kind: input.formKind ?? null,
      wipo_status: input.wipoStatus ?? null,
      national_status: input.nationalStatus ?? null,
      local_agent_name: input.localAgentName ?? null,
      source_url: input.sourceUrl,
      source_reference: input.sourceReference,
      source_retrieved_at: input.sourceRetrievedAt,
      application_date: input.applicationDate ?? null,
      international_registration_date: input.internationalRegistrationDate ?? null,
      designation_effective_date: input.designationEffectiveDate ?? null,
      notification_date: input.notificationDate ?? null,
      publication_date: input.publicationDate ?? null,
      statement_date: null,
      dependency_end_date: input.dependencyEndDate ?? null,
      renewal_due_date: input.renewalDueDate ?? null,
    },
  });
}

export async function fetchMadridWorkspace(recordId: string): Promise<MadridWorkspace> {
  return apiRequest(
    `/api/ip/international-registrations/${encodeURIComponent(recordId)}/workspace`,
  );
}

export async function recordMadridAction(input: {
  recordId: string;
  expectedVersion: number;
  expectedLifecycleVersion: number;
  actionKind: MadridActionKind;
  authority: "wipo" | "office_of_origin" | "national_office" | "local_agent" | "client" | "internal";
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  sourceUrl?: string | null;
  sourceReference: string;
  sourceRetrievedAt: string;
  evidenceRefs?: string[];
  documentRefs?: string[];
  deadlineRefs?: string[];
  costItemRefs?: string[];
  wipoStatus?: string | null;
  nationalStatus?: string | null;
  localAgentName?: string | null;
  irNumber?: string | null;
  internationalRegistrationDate?: string | null;
  notificationDate?: string | null;
  publicationDate?: string | null;
  statementDate?: string | null;
  renewalDueDate?: string | null;
  reconcilesEventId?: string | null;
  reconciliationDecision?: "same_fact" | "keep_separate" | "reject_candidate" | null;
  acknowledgedExceptionCodes?: string[];
  details?: Record<string, unknown>;
}): Promise<{
  record: MadridRecord;
  event: IpDocketEvent;
  status_applied: boolean;
  impact_review_only: boolean;
}> {
  return apiRequest(
    `/api/ip/international-registrations/${encodeURIComponent(input.recordId)}/actions`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        expected_lifecycle_version: input.expectedLifecycleVersion,
        action_kind: input.actionKind,
        authority: input.authority,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        source_url: input.sourceUrl ?? null,
        source_reference: input.sourceReference,
        source_retrieved_at: input.sourceRetrievedAt,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
        deadline_refs: input.deadlineRefs ?? [],
        cost_item_refs: input.costItemRefs ?? [],
        wipo_status: input.wipoStatus ?? null,
        national_status: input.nationalStatus ?? null,
        local_agent_name: input.localAgentName ?? null,
        ir_number: input.irNumber ?? null,
        international_registration_date: input.internationalRegistrationDate ?? null,
        notification_date: input.notificationDate ?? null,
        publication_date: input.publicationDate ?? null,
        statement_date: input.statementDate ?? null,
        renewal_due_date: input.renewalDueDate ?? null,
        reconciles_event_id: input.reconcilesEventId ?? null,
        reconciliation_decision: input.reconciliationDecision ?? null,
        acknowledged_exception_codes: input.acknowledgedExceptionCodes ?? [],
        details: input.details ?? {},
      },
    },
  );
}

export const IP_WATCH_PAGE_SIZE = 100;

export async function fetchIpWatchWorkspace(
  docketId?: string | null,
  page: { offset?: number; limit?: number } = {},
): Promise<IpWatchWorkspace> {
  const params = new URLSearchParams({
    limit: String(page.limit ?? IP_WATCH_PAGE_SIZE),
    offset: String(page.offset ?? 0),
  });
  if (docketId) params.set("docket_id", docketId);
  return apiRequest(`/api/ip/watch?${params.toString()}`);
}

/** Public source lineage of one Trade Marks Journal PDF the official listing names. */
export type IpPublicJournalDocument = {
  id: string;
  journal_number: string;
  journal_date: string;
  available_on: string | null;
  file_name: string;
  source_url: string;
  status: "pending" | "parsed" | "needs_review" | "failed";
  attempts: number;
  content_sha256: string | null;
  byte_size: number | null;
  page_count: number | null;
  entry_count: number;
  review_count: number;
  parser_version: string | null;
  error_code: string | null;
  retrieved_at: string | null;
  workspace_status: string | null;
  workspace_entries_compared: number | null;
};

export type IpPublicJournalReviewItem = {
  id: string;
  document_id: string;
  journal_number: string;
  journal_date: string;
  page_start: number;
  page_end: number;
  journal_page: string | null;
  review_reason: string | null;
  application_number: string | null;
  source_url: string;
};

export type IpJournalFeedStatus = {
  source_key: string;
  listing_url: string;
  attribution: string;
  /** Platform kill switch: false means no IP India request is made at all. */
  global_enabled: boolean;
  setting: {
    enabled: boolean;
    version: number;
    run_as_membership_id: string;
    updated_by_membership_id: string;
    updated_at: string;
  } | null;
  last_check: {
    status: "succeeded" | "failed" | "refused";
    reason_code: string | null;
    http_status: number | null;
    issues_listed: number;
    documents_discovered: number;
    checked_at: string;
  } | null;
  documents: IpPublicJournalDocument[];
  review_items: IpPublicJournalReviewItem[];
  review_total: number;
};

export async function fetchIpJournalFeedStatus(): Promise<IpJournalFeedStatus> {
  return apiRequest("/api/ip/watch/journal-feed");
}

export async function updateIpJournalFeedSetting(input: {
  enabled: boolean;
  expectedVersion: number | null;
}): Promise<IpJournalFeedStatus> {
  return apiRequest("/api/ip/watch/journal-feed", {
    method: "PUT",
    body: { enabled: input.enabled, expected_version: input.expectedVersion },
  });
}

/** Recorded journal entries the viewer may see, searched on the server. */
export async function searchIpJournalPublications(
  query: string,
): Promise<{ publications: IpJournalPublication[] }> {
  const params = new URLSearchParams({ limit: "25" });
  if (query.trim()) params.set("q", query.trim());
  return apiRequest(`/api/ip/watch/publications?${params.toString()}`);
}

export async function createIpWatchProfile(input: {
  docketId: string;
  name: string;
  providerKey: string;
  wordTerms: string[];
  phoneticTerms: string[];
  deviceReferences: string[];
  classNumbers: number[];
  proprietorTerms: string[];
  jurisdictions: string[];
  frequency: IpWatchProfile["frequency"];
  recipientMembershipIds: string[];
  maxCostMinorPerPeriod: number;
  costCurrency: string;
}): Promise<IpWatchProfile> {
  return apiRequest("/api/ip/watch/profiles", {
    method: "POST",
    body: {
      docket_id: input.docketId,
      name: input.name,
      provider_key: input.providerKey,
      word_terms: input.wordTerms,
      phonetic_terms: input.phoneticTerms,
      device_references: input.deviceReferences,
      class_numbers: input.classNumbers,
      proprietor_terms: input.proprietorTerms,
      jurisdictions: input.jurisdictions,
      frequency: input.frequency,
      recipient_membership_ids: input.recipientMembershipIds,
      max_cost_minor_per_period: input.maxCostMinorPerPeriod,
      cost_currency: input.costCurrency,
    },
  });
}

export async function updateIpWatchProfileStatus(input: {
  profileId: string;
  expectedVersion: number;
  pollStatus: "active" | "paused" | "disabled";
  reason: string;
}): Promise<IpWatchProfile & { intake_profile_count: number }> {
  return apiRequest(`/api/ip/watch/profiles/${encodeURIComponent(input.profileId)}/status`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      poll_status: input.pollStatus,
      reason: input.reason,
    },
  });
}

export async function ingestIpJournal(input: {
  idempotencyKey: string;
  providerKey: string;
  costMinor: number;
  publication: {
    application_id?: string | null;
    journal_number: string;
    journal_date: string;
    publication_kind: "advertisement" | "correction" | "readvertisement";
    application_number: string;
    mark_text?: string | null;
    device_reference?: string | null;
    proprietor_name?: string | null;
    office: string;
    jurisdiction: string;
    class_numbers: number[];
    goods_services: Record<string, string[]>;
    publication_scope: IpJournalPublicationScope;
    source_url: string;
    source_page?: string | null;
    source_status: "available" | "unavailable" | "stale";
    source_retrieved_at?: string | null;
    parser_version: string;
    attribution: Record<string, unknown>;
    raw_evidence: IpJournalCapturedEvidence;
    supersedes_publication_id?: string | null;
    correction_reason?: string | null;
  };
}): Promise<IpJournalIngestResult> {
  return apiRequest("/api/ip/watch/journal-ingestions", {
    method: "POST",
    body: {
      idempotency_key: input.idempotencyKey,
      provider_key: input.providerKey,
      external_call: false,
      cost_minor: input.costMinor,
      currency: "INR",
      publications: [input.publication],
    },
  });
}

export async function decideIpWatchHit(input: {
  hitId: string;
  expectedVersion: number;
  disposition: IpWatchDisposition;
  reason: string;
  sourceConfirmed: boolean;
}): Promise<IpWatchHit> {
  return apiRequest(`/api/ip/watch/hits/${encodeURIComponent(input.hitId)}/disposition`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      disposition: input.disposition,
      reason: input.reason,
      source_confirmed: input.sourceConfirmed,
    },
  });
}

export async function createIpWatchHandoff(input: {
  hitId: string;
  handoffKind: IpWatchHandoff["handoff_kind"];
  applicationId?: string | null;
  representedSide?: "applicant" | "opponent";
  title?: string | null;
  matterCode?: string | null;
  dueOn?: string | null;
  assigneeMembershipId?: string | null;
  notes?: string | null;
}): Promise<IpWatchHandoff> {
  return apiRequest(`/api/ip/watch/hits/${encodeURIComponent(input.hitId)}/handoffs`, {
    method: "POST",
    body: {
      handoff_kind: input.handoffKind,
      application_id: input.applicationId ?? null,
      represented_side: input.representedSide ?? "opponent",
      title: input.title ?? null,
      matter_code: input.matterCode ?? null,
      due_on: input.dueOn ?? null,
      assignee_membership_id: input.assigneeMembershipId ?? null,
      notes: input.notes ?? null,
    },
  });
}

export async function fetchIpRegistryWorkspaces(
  docketId?: string | null,
  limit = 25,
  offset = 0,
): Promise<IpRegistryWorkspacePage> {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (docketId) query.set("docket_id", docketId);
  return apiRequest(`/api/ip/registry-links?${query}`);
}

export async function fetchIpRegistryDiffs(
  linkId: string,
  limit = 50,
  offset = 0,
): Promise<IpRegistryDiffPage> {
  const query = new URLSearchParams({
    resolution: "unresolved",
    limit: String(limit),
    offset: String(offset),
  });
  return apiRequest(
    `/api/ip/registry-links/${encodeURIComponent(linkId)}/diffs?${query}`,
  );
}

export async function createIpRegistryLink(input: {
  docketId: string;
  applicationId?: string | null;
  proceedingId?: string | null;
  office: string;
  jurisdiction: string;
  identifierKind: IpIdentifier["identifier_kind"];
  rawIdentifier: string;
  sourceUrl: string;
  matchConfidence: number;
  matchEvidence?: Record<string, unknown>;
}): Promise<IpRegistryLink> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/registry-links`, {
    method: "POST",
    body: {
      application_id: input.applicationId ?? null,
      proceeding_id: input.proceedingId ?? null,
      provider_key: "ipindia-registry",
      office: input.office,
      jurisdiction: input.jurisdiction,
      identifier_kind: input.identifierKind,
      raw_identifier: input.rawIdentifier,
      source_url: input.sourceUrl,
      match_confidence: input.matchConfidence,
      match_evidence: input.matchEvidence ?? {},
      terms_version: null,
      capability_version: "manual-evidence-v1",
    },
  });
}

export async function decideIpRegistryMatch(input: {
  linkId: string;
  expectedVersion: number;
  decision: "confirm" | "mismatch" | "retire";
  reason: string;
}): Promise<IpRegistryLink> {
  return apiRequest(
    `/api/ip/registry-links/${encodeURIComponent(input.linkId)}/match-decision`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        decision: input.decision,
        reason: input.reason,
      },
    },
  );
}

export async function recordIpRegistryManualSnapshot(input: {
  linkId: string;
  expectedLinkVersion: number;
  idempotencyKey: string;
  sourceUrl: string;
  sourceRetrievedAt: string;
  parserVersion: string;
  attribution?: Record<string, unknown>;
  rawSnapshot: Record<string, unknown>;
  normalizedSnapshot: Record<string, unknown>;
  supersedesSnapshotId?: string | null;
  correctionReason?: string | null;
}): Promise<IpRegistrySnapshotResult> {
  return apiRequest(
    `/api/ip/registry-links/${encodeURIComponent(input.linkId)}/snapshots/manual`,
    {
      method: "POST",
      body: {
        expected_link_version: input.expectedLinkVersion,
        idempotency_key: input.idempotencyKey,
        source_url: input.sourceUrl,
        source_retrieved_at: input.sourceRetrievedAt,
        parser_version: input.parserVersion,
        schema_version: 1,
        attribution: input.attribution ?? {},
        raw_snapshot: input.rawSnapshot,
        normalized_snapshot: input.normalizedSnapshot,
        supersedes_snapshot_id: input.supersedesSnapshotId ?? null,
        correction_reason: input.correctionReason ?? null,
      },
    },
  );
}

export async function recordIpRegistryFailure(input: {
  linkId: string;
  expectedLinkVersion: number;
  idempotencyKey: string;
  responseClass:
    | "authentication"
    | "rate_limit"
    | "parse_error"
    | "provider_outage"
    | "configuration"
    | "policy"
    | "unknown";
  error: string;
  externalCall?: boolean;
}): Promise<IpRegistrySnapshotResult> {
  return apiRequest(`/api/ip/registry-links/${encodeURIComponent(input.linkId)}/failures`, {
    method: "POST",
    body: {
      expected_link_version: input.expectedLinkVersion,
      idempotency_key: input.idempotencyKey,
      response_class: input.responseClass,
      error: input.error,
      external_call: input.externalCall ?? false,
    },
  });
}

export async function resolveIpRegistryDiff(input: {
  diffId: string;
  expectedVersion: number;
  decision: "accept" | "reject" | "map" | "defer";
  reason: string;
  mappedFieldPath?: string | null;
  effectiveAt?: string | null;
  responsibleMembershipId?: string | null;
}): Promise<IpRegistryDiff> {
  return apiRequest(`/api/ip/registry-diffs/${encodeURIComponent(input.diffId)}/resolve`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      decision: input.decision,
      reason: input.reason,
      mapped_field_path: input.mappedFieldPath ?? null,
      effective_at: input.effectiveAt ?? null,
      responsible_membership_id: input.responsibleMembershipId ?? null,
    },
  });
}

export async function fetchIpTrackedCaseReferences(
  docketId: string,
): Promise<IpTrackedCaseReference[]> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/tracked-case-references`,
  );
}

export async function createIpTrackedCaseReference(input: {
  docketId: string;
  proceedingId: string;
  trackedCaseId: string;
  purpose: string;
  evidenceReference: string;
}): Promise<IpTrackedCaseReference> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/tracked-case-references`,
    {
      method: "POST",
      body: {
        proceeding_id: input.proceedingId,
        tracked_case_id: input.trackedCaseId,
        purpose: input.purpose,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function decideIpTrackedCaseReference(input: {
  linkId: string;
  expectedVersion: number;
  decision: "confirm" | "mismatch" | "retire";
  reason: string;
}): Promise<IpTrackedCaseReference> {
  return apiRequest(
    `/api/ip/tracked-case-references/${encodeURIComponent(input.linkId)}/decision`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        decision: input.decision,
        reason: input.reason,
      },
    },
  );
}

export async function fetchIpDocketMatterLinks(
  docketId: string,
): Promise<IpMatterLinkList> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/matter-links`,
  );
}

export async function fetchMatterIpLinks(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<IpMatterLinkList> {
  return apiRequest(`/api/matters/${encodeURIComponent(matterId)}/ip-links`, {
    signal: options?.signal,
  });
}

export async function createIpDocketMatterLink(input: {
  docketId: string;
  matterId: string;
  relationRole: IpMatterRelationRole;
  reason: string;
  sourceReference?: string | null;
  expectedDocketUpdatedAt: string;
}): Promise<IpMatterLink> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/matter-links`,
    {
      method: "POST",
      body: {
        matter_id: input.matterId,
        relation_role: input.relationRole,
        reason: input.reason,
        source_reference: input.sourceReference ?? null,
        expected_docket_updated_at: input.expectedDocketUpdatedAt,
      },
    },
  );
}

export async function retireIpDocketMatterLink(input: {
  docketId: string;
  linkId: string;
  reason: string;
  expectedLinkUpdatedAt: string;
  expectedDocketUpdatedAt: string;
}): Promise<{ link: IpMatterLink; operational_pointer_cleared: boolean }> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/matter-links/${encodeURIComponent(input.linkId)}/retire`,
    {
      method: "POST",
      body: {
        reason: input.reason,
        expected_link_updated_at: input.expectedLinkUpdatedAt,
        expected_docket_updated_at: input.expectedDocketUpdatedAt,
      },
    },
  );
}

export async function fetchIpRenewalPortfolio(): Promise<IpRenewalPortfolio> {
  return apiRequest("/api/ip/renewals/portfolio");
}

export async function scheduleIpRenewalReminders(input: {
  docketId: string;
  term: Pick<IpRenewalTerm, "id" | "state" | "version" | "updated_at">;
  reminderOffsetsDays?: number[];
}): Promise<{
  term_id: string;
  created_count: number;
  existing_count: number;
  intents: Array<{
    id: string;
    recipient_membership_id: string | null;
    recipient_label: string;
    role: string;
    event_type: string;
    status: string;
    scheduled_for: string | null;
    delivered_at: string | null;
  }>;
}> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/renewal-terms/${encodeURIComponent(input.term.id)}/instruction-reminders`,
    {
      method: "POST",
      body: {
        expected_state: input.term.state,
        expected_version: input.term.version,
        expected_updated_at: input.term.updated_at,
        reminder_offsets_days: input.reminderOffsetsDays ?? [90, 60, 30, 7, 1],
      },
    },
  );
}

export async function createIpRenewalInstruction(input: {
  docketId: string;
  termId: string;
  decision: IpRenewalInstruction["decision"];
  scope: Record<string, unknown>;
  sourceChannel: string;
  authorityName: string;
  authorityReference?: string | null;
  evidenceRefs: string[];
  receivedAt: string;
  currentInstruction?: IpRenewalInstruction | null;
}): Promise<IpRenewalTerm> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/renewal-terms/${encodeURIComponent(input.termId)}/instructions`,
    {
      method: "POST",
      body: {
        decision: input.decision,
        scope: input.scope,
        options: [],
        source_channel: input.sourceChannel,
        authority_name: input.authorityName,
        authority_reference: input.authorityReference ?? null,
        evidence_refs: input.evidenceRefs,
        received_at: input.receivedAt,
        expected_current_instruction_id: input.currentInstruction?.id ?? null,
        expected_current_row_version: input.currentInstruction?.row_version ?? null,
      },
    },
  );
}

export async function acknowledgeIpRenewalInstruction(input: {
  docketId: string;
  termId: string;
  instruction: IpRenewalInstruction;
  status: "accepted" | "rejected" | "clarification_required";
  reason: string;
}): Promise<IpRenewalTerm> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/renewal-terms/${encodeURIComponent(input.termId)}/instructions/${encodeURIComponent(input.instruction.id)}/acknowledge`,
    {
      method: "POST",
      body: {
        expected_status: "pending",
        expected_row_version: input.instruction.row_version,
        expected_updated_at: input.instruction.updated_at,
        status: input.status,
        reason: input.reason,
      },
    },
  );
}

/** Evidence the renewal transition validator accepts for this term, by its own rules. */
export type IpRenewalReferenceEvent = {
  id: string;
  event_kind: string;
  effective_at: string;
  source_reference: string | null;
  reason: string | null;
};

export type IpRenewalTransitionReferences = {
  term_id: string;
  filing_events: IpRenewalReferenceEvent[];
  acceptance_events: IpRenewalReferenceEvent[];
  certificate_documents: Array<{ id: string; title: string; current_version: number }>;
  /** A next-term deadline is accepted only when trigger_event_id is the acceptance event used. */
  next_term_deadlines: Array<{
    id: string;
    title: string;
    result_on: string | null;
    state: string;
    trigger_event_id: string | null;
  }>;
};

export async function fetchIpRenewalTransitionReferences(input: {
  docketId: string;
  termId: string;
}): Promise<IpRenewalTransitionReferences> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/renewal-terms/${encodeURIComponent(input.termId)}/transition-references`,
  );
}

export async function transitionIpRenewalTerm(input: {
  docketId: string;
  term: IpRenewalTerm;
  targetState: IpRenewalState;
  reason: string;
  feeCostItemId?: string | null;
  filingInitiatedReference?: string | null;
  filingEventId?: string | null;
  acceptanceEventId?: string | null;
  certificateDocumentId?: string | null;
  nextTermDeadlineId?: string | null;
}): Promise<IpRenewalTerm> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/renewal-terms/${encodeURIComponent(input.term.id)}/transition`,
    {
      method: "POST",
      body: {
        expected_state: input.term.state,
        expected_version: input.term.version,
        expected_updated_at: input.term.updated_at,
        target_state: input.targetState,
        reason: input.reason,
        fee_cost_item_id: input.feeCostItemId ?? null,
        filing_initiated_reference: input.filingInitiatedReference ?? null,
        filing_event_id: input.filingEventId ?? null,
        acceptance_event_id: input.acceptanceEventId ?? null,
        certificate_document_id: input.certificateDocumentId ?? null,
        next_term_deadline_id: input.nextTermDeadlineId ?? null,
      },
    },
  );
}

export async function fetchIpSharedHearings(
  docketId: string,
): Promise<{ docket_id: string; hearings: IpSharedHearing[] }> {
  const params = new URLSearchParams({ docket_id: docketId });
  return apiRequest(`/api/ip/hearings?${params.toString()}`);
}

export async function createIpSharedHearing(input: {
  docketId: string;
  hearingOn: string;
  timeStatus: "exact" | "session" | "time_not_published";
  hearingTime?: string | null;
  sessionLabel?: string | null;
  timezone: string;
  forumName: string;
  judgeName?: string | null;
  purpose: string;
  hearingMode: "physical" | "virtual" | "hybrid" | "unknown";
  locationText?: string | null;
  meetingUrl?: string | null;
  source: string;
  sourceRefType?: string | null;
  sourceRefId?: string | null;
  responsibleMembershipId?: string | null;
  attendeeMembershipIds: string[];
  reminderOffsetsHours: number[];
  reminderChannels: Array<"in_app" | "email" | "sms" | "whatsapp">;
  reminderRecipientMembershipIds: string[];
}): Promise<IpSharedHearing> {
  return apiRequest("/api/ip/hearings", {
    method: "POST",
    body: {
      docket_id: input.docketId,
      hearing_on: input.hearingOn,
      time_status: input.timeStatus,
      hearing_time: input.hearingTime ?? null,
      session_label: input.sessionLabel ?? null,
      timezone: input.timezone,
      forum_name: input.forumName,
      judge_name: input.judgeName ?? null,
      purpose: input.purpose,
      hearing_mode: input.hearingMode,
      location_text: input.locationText ?? null,
      meeting_url: input.meetingUrl ?? null,
      source: input.source,
      source_ref_type: input.sourceRefType ?? null,
      source_ref_id: input.sourceRefId ?? null,
      responsible_membership_id: input.responsibleMembershipId ?? null,
      attendee_membership_ids: input.attendeeMembershipIds,
      reminder_policy: {
        offsets_hours: input.reminderOffsetsHours,
        channels: input.reminderChannels,
        recipient_membership_ids: input.reminderRecipientMembershipIds,
        escalation_membership_id: input.responsibleMembershipId ?? null,
        date_reminder_local_time: "18:00:00",
        critical: true,
      },
    },
  });
}

export async function updateIpSharedHearing(input: {
  docketId: string;
  hearingId: string;
  hearingOn?: string;
  timeStatus?: "exact" | "session" | "time_not_published";
  hearingTime?: string | null;
  sessionLabel?: string | null;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
}): Promise<IpSharedHearing> {
  return apiRequest(`/api/ip/hearings/${encodeURIComponent(input.hearingId)}`, {
    method: "PATCH",
    body: {
      docket_id: input.docketId,
      ...(input.hearingOn ? { hearing_on: input.hearingOn } : {}),
      ...(input.timeStatus ? { time_status: input.timeStatus } : {}),
      ...(input.hearingTime !== undefined ? { hearing_time: input.hearingTime } : {}),
      ...(input.sessionLabel !== undefined ? { session_label: input.sessionLabel } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
  });
}

export async function fetchIpDeadlineWorkspace(
  docketId: string,
): Promise<IpDeadlineWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/deadline-workspace`,
  );
}

export async function proposeIpWorkingCalendar(input: {
  key: string;
  name: string;
  jurisdiction: string;
  office: string;
  timezone: string;
  holidays: string[];
  sourceReference: string;
  sourceHash: string;
  effectiveFrom: string;
}): Promise<IpWorkingCalendarVersion> {
  return apiRequest("/api/ip/working-calendars", {
    method: "POST",
    body: {
      key: input.key,
      name: input.name,
      jurisdiction: input.jurisdiction,
      office: input.office || null,
      timezone: input.timezone,
      weekend_days: [5, 6],
      holidays: input.holidays,
      exceptional_working_days: [],
      source_priority: ["official_source"],
      source_reference: input.sourceReference,
      source_hash: input.sourceHash,
      effective_from: input.effectiveFrom,
      effective_until: null,
    },
  });
}

export async function activateIpWorkingCalendar(input: {
  calendarVersionId: string;
  reason: string;
  conflictReviewed: boolean;
}): Promise<IpWorkingCalendarVersion> {
  return apiRequest(
    `/api/ip/working-calendars/${encodeURIComponent(input.calendarVersionId)}/activate`,
    {
      method: "POST",
      body: { reason: input.reason, conflict_reviewed: input.conflictReviewed },
    },
  );
}

/** The proposer withdraws its own candidate calendar; it is retired, never deleted. */
export async function withdrawIpWorkingCalendar(input: {
  calendarVersionId: string;
  reason: string;
}): Promise<IpWorkingCalendarVersion> {
  return apiRequest(
    `/api/ip/working-calendars/${encodeURIComponent(input.calendarVersionId)}/withdraw`,
    { method: "POST", body: { reason: input.reason } },
  );
}

export async function proposeIpDeadlineRule(input: {
  key: string;
  jurisdiction: string;
  office: string;
  rightKind: string;
  /** Opposition rules carry their exact scope; docket-level rules send null. */
  proceedingKind?: string | null;
  role?: string | null;
  stage: string;
  sourceRecordId: string;
  sourceReference: string;
  sourceHash: string;
  effectiveFrom: string;
  triggerKind: string;
  durationValue: number;
  calendarMethod: "calendar_days" | "business_days" | "month_anniversary";
  ruleCitation: string;
  fixtureCalculation: Record<string, unknown>;
  fixtureExpectedState: "candidate" | "provisional";
  fixtureExpectedResultOn: string | null;
}): Promise<IpDeadlineRuleVersion> {
  return apiRequest("/api/ip/deadline-rules", {
    method: "POST",
    body: {
      key: input.key,
      rule_kind: "deadline",
      jurisdiction: input.jurisdiction,
      office: input.office || null,
      right_kind: input.rightKind,
      proceeding_kind: input.proceedingKind ?? null,
      role: input.role ?? null,
      stage: input.stage,
      source_record_id: input.sourceRecordId,
      source_hash: input.sourceHash,
      source_reference: input.sourceReference,
      effective_from: input.effectiveFrom,
      effective_until: null,
      engine_compatibility: "caseops-ip-deadline-v1",
      definition: {
        deadline_kind: "legal_deadline",
        trigger_kind: input.triggerKind,
        duration_value: input.durationValue,
        duration_unit: input.calendarMethod === "month_anniversary" ? "months" : "days",
        calendar_method: input.calendarMethod,
        direction: "after",
        include_base_date: false,
        next_working_day: true,
        extension_days: 0,
        rule_citation: input.ruleCitation,
      },
      fixtures: [
        {
          id: "ui-governance-fixture",
          fixture_kind: "boundary",
          calculation: input.fixtureCalculation,
          expected_state: input.fixtureExpectedState,
          expected_result_on: input.fixtureExpectedResultOn,
          evidence_reference: input.sourceReference,
        },
      ],
    },
  });
}

export type IpDeadlineRuleImpact = {
  rule_version_id: string;
  impact_token: string;
  company_policy_count: number;
  open_deadline_count: number;
  candidate_deadline_count: number;
  confirmed_deadlines_preserved: true;
  /** Active versions a candidate's activation retires; needs explicit supersession. */
  superseded_versions: number[];
};

export async function fetchIpDeadlineRuleImpact(
  ruleVersionId: string,
): Promise<IpDeadlineRuleImpact> {
  return apiRequest(
    `/api/ip/deadline-rules/${encodeURIComponent(ruleVersionId)}/impact`,
  );
}

export async function activateIpDeadlineRule(input: {
  ruleVersionId: string;
  reviewerMembershipId: string;
  impactAcknowledged: boolean;
  impactReason: string;
  /** From the impact preview the activator saw; required once the rule set has policies or open deadlines. */
  impactToken?: string | null;
  /** Retire the overlapping active versions the preview named. */
  supersedeOverlapping?: boolean;
}): Promise<IpDeadlineRuleVersion> {
  return apiRequest(
    `/api/ip/deadline-rules/${encodeURIComponent(input.ruleVersionId)}/activate`,
    {
      method: "POST",
      body: {
        reviewer_membership_id: input.reviewerMembershipId,
        impact_acknowledged: input.impactAcknowledged,
        impact_reason: input.impactReason,
        impact_token: input.impactToken ?? null,
        supersede_overlapping: input.supersedeOverlapping ?? false,
        select_for_company: true,
        auto_confirm_eligible: false,
        internal_target_policy: {},
      },
    },
  );
}

export async function fetchIpRulePolicies(): Promise<IpCompanyRulePolicy[]> {
  return apiRequest("/api/ip/rule-policies");
}

/** RULE-GOV-04 compare-and-swap: null `expectedPolicyVersion` asserts no policy exists yet. */
export async function selectIpRulePolicy(input: {
  ruleVersionId: string;
  expectedPolicyVersion: number | null;
  autoConfirmEligible: boolean;
}): Promise<IpCompanyRulePolicy> {
  return apiRequest("/api/ip/rule-policies", {
    method: "PUT",
    body: {
      rule_version_id: input.ruleVersionId,
      expected_policy_version: input.expectedPolicyVersion,
      auto_confirm_eligible: input.autoConfirmEligible,
      internal_target_policy: {},
    },
  });
}

export async function transitionIpDeadlineRule(input: {
  ruleVersionId: string;
  impactToken: string;
  reason: string;
  emergencyDisable: boolean;
}): Promise<IpDeadlineRuleVersion> {
  return apiRequest(
    `/api/ip/deadline-rules/${encodeURIComponent(input.ruleVersionId)}/transition`,
    {
      method: "POST",
      body: {
        impact_token: input.impactToken,
        reason: input.reason,
        emergency_disable: input.emergencyDisable,
      },
    },
  );
}

export async function proposeIpLegalDeadline(input: {
  docketId: string;
  title: string;
  ruleVersionId: string;
  calendarVersionId: string;
  baseDate: string | null;
  baseDateCertainty: "certain" | "uncertain" | "conflicting" | "unknown";
  critical: boolean;
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadlines`, {
    method: "POST",
    body: {
      title: input.title,
      trigger_event_id: null,
      rule_version_id: input.ruleVersionId,
      calendar_version_id: input.calendarVersionId,
      base_date: input.baseDate,
      base_date_certainty: input.baseDateCertainty,
      date_precision: input.baseDate ? "date" : "unknown",
      is_critical: input.critical,
    },
  });
}

export async function fetchIpDeadlineImpact(
  deadlineId: string,
): Promise<IpDeadlineImpact> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(deadlineId)}/impact`);
}

export async function fetchIpDeadlineDependencies(
  deadlineId: string,
): Promise<IpDeadlineDependencies> {
  return apiRequest(
    `/api/ip/deadlines/${encodeURIComponent(deadlineId)}/dependencies`,
  );
}

export type IpResponsibilityAssignmentInput = {
  membership_id: string;
  role: "primary" | "backup" | "supervisor" | "docketing";
  accepted: boolean;
  replacement_source: string;
  escalation_policy: Record<string, unknown>;
};

export async function confirmIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  responsibilities: IpResponsibilityAssignmentInput[];
  internalTargetOn: string | null;
  reminderOffsetsDays: number[];
  correctedResultOn?: string | null;
  correctionReason?: string | null;
  correctionEvidenceReference?: string | null;
  impactToken?: string | null;
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/confirm`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      responsibilities: input.responsibilities,
      internal_target_on: input.internalTargetOn,
      reminder_offsets_days: input.reminderOffsetsDays,
      corrected_result_on: input.correctedResultOn ?? null,
      correction_reason: input.correctionReason ?? null,
      correction_evidence_reference: input.correctionEvidenceReference ?? null,
      impact_token: input.impactToken ?? null,
    },
  });
}

export async function overrideIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  newResultOn: string;
  reason: string;
  evidenceReference: string;
  impactToken: string;
  responsibilities: IpResponsibilityAssignmentInput[];
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/override`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      new_result_on: input.newResultOn,
      reason: input.reason,
      evidence_reference: input.evidenceReference,
      impact_token: input.impactToken,
      responsibilities: input.responsibilities,
      internal_target_on: null,
      reminder_offsets_days: [7, 1, 0],
    },
  });
}

export async function recalculateIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  baseDate: string | null;
  certainty: "certain" | "uncertain" | "conflicting" | "unknown";
  reason: string;
  evidenceReference: string;
}): Promise<IpLegalDeadline> {
  return apiRequest(
    `/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/recalculate`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        trigger_event_id: null,
        base_date: input.baseDate,
        base_date_certainty: input.certainty,
        reason: input.reason,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function completeIpLegalDeadline(input: {
  deadlineId: string;
  expectedVersion: number;
  evidenceReference: string;
  attestation: string;
}): Promise<IpLegalDeadline> {
  return apiRequest(`/api/ip/deadlines/${encodeURIComponent(input.deadlineId)}/complete`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      evidence_reference: input.evidenceReference,
      attestation: input.attestation,
    },
  });
}

export async function fetchIpCoreRecords(docketId: string): Promise<IpCoreRecords> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/core-records`);
}

export async function createIpOppositionProceeding(input: {
  docketId: string;
  applicationId: string;
  side: "applicant" | "opponent";
  office: string;
  jurisdiction: string;
  originKind: "linked_application" | "registry_event" | "watch_hit" | "manual_intake";
  oppositionNumber?: string | null;
  identifierSource: string;
  identifierEffectiveFrom: string;
}): Promise<IpProceeding> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings`, {
    method: "POST",
    body: {
      application_id: input.applicationId,
      proceeding_kind: "opposition",
      side: input.side,
      office: input.office,
      jurisdiction: input.jurisdiction,
      stage: "draft",
      origin_kind: input.originKind,
      source_pending_identifier_allocation: !input.oppositionNumber?.trim(),
      opposition_number: input.oppositionNumber?.trim()
        ? {
            raw_value: input.oppositionNumber.trim(),
            source: input.identifierSource,
            effective_from: input.identifierEffectiveFrom,
            is_primary: true,
          }
        : null,
    },
  });
}

export async function fetchIpOppositionWorkspace(input: {
  docketId: string;
  proceedingId: string;
}): Promise<IpOppositionWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-workspace`,
  );
}

export async function createIpPostRegistrationProceeding(input: {
  docketId: string;
  applicationId: string;
  proceedingKind: IpPostRegistrationKind;
  side: "claimant" | "respondent";
  office: string;
  jurisdiction: string;
  originKind: "linked_application" | "registry_event" | "watch_hit" | "manual_intake";
  proceedingNumber?: string | null;
  identifierSource: string;
  identifierEffectiveFrom: string;
}): Promise<IpProceeding> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings`, {
    method: "POST",
    body: {
      application_id: input.applicationId,
      proceeding_kind: input.proceedingKind,
      side: input.side,
      office: input.office,
      jurisdiction: input.jurisdiction,
      stage: "draft",
      origin_kind: input.originKind,
      source_pending_identifier_allocation: !input.proceedingNumber?.trim(),
      proceeding_number: input.proceedingNumber?.trim()
        ? {
            raw_value: input.proceedingNumber.trim(),
            source: input.identifierSource,
            effective_from: input.identifierEffectiveFrom,
            is_primary: true,
          }
        : null,
    },
  });
}

export async function fetchIpPostRegistrationWorkspace(input: {
  docketId: string;
  proceedingId: string;
}): Promise<IpPostRegistrationWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/post-registration-workspace`,
  );
}

export async function saveIpPostRegistrationWorkspace(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  expectedProfileEventId?: string | null;
  effectiveAt: string;
  responsibleMembershipId: string;
  source: "manual" | "registry" | "integration" | "system";
  sourceReference: string;
  reason: string;
  evidenceRefs?: string[];
  documentRefs: string[];
  profile: Omit<IpPostRegistrationProfile, "lawyer_confirmed_by_membership_id">;
}): Promise<IpPostRegistrationWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/post-registration-workspace`,
    {
      method: "PUT",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        expected_profile_event_id: input.expectedProfileEventId ?? null,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        source: input.source,
        source_reference: input.sourceReference,
        reason: input.reason,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs,
        profile: input.profile,
      },
    },
  );
}

export type IpPostRegistrationActionKind =
  | "stage_update"
  | "parallel_proceeding_link"
  | "interim_stay"
  | "stay_lifted"
  | "order_recorded"
  | "closure"
  | "disposition_candidate"
  | "disposition_review";

export async function recordIpPostRegistrationAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  actionKind: IpPostRegistrationActionKind;
  effectiveAt: string;
  responsibleMembershipId: string;
  source: "manual" | "registry" | "integration" | "system";
  sourceReference: string;
  reason: string;
  evidenceRefs?: string[];
  documentRefs?: string[];
  stage?: string | null;
  authorityReference?: string | null;
  parallelProceedingId?: string | null;
  legalEffect?: string | null;
  legalEffectiveDate?: string | null;
  candidateDisposition?:
    | "rectify_registration"
    | "cancel_registration"
    | "remove_for_non_use"
    | "no_change"
    | null;
  candidateEventId?: string | null;
  reviewDecision?: "approved" | "rejected" | null;
  authorizedConfirmation?: string | null;
}): Promise<IpPostRegistrationWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/post-registration-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        source: input.source,
        source_reference: input.sourceReference,
        reason: input.reason,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
        stage: input.stage ?? null,
        authority_reference: input.authorityReference ?? null,
        parallel_proceeding_id: input.parallelProceedingId ?? null,
        legal_effect: input.legalEffect ?? null,
        legal_effective_date: input.legalEffectiveDate ?? null,
        candidate_disposition: input.candidateDisposition ?? null,
        candidate_event_id: input.candidateEventId ?? null,
        review_decision: input.reviewDecision ?? null,
        authorized_confirmation: input.authorizedConfirmation ?? null,
      },
    },
  );
}

export async function fetchIpOppositionApplicantWorkflow(input: {
  docketId: string;
  proceedingId: string;
}): Promise<IpOppositionApplicantWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/applicant-workflow`,
  );
}

export async function fetchIpOppositionOpponentWorkflow(input: {
  docketId: string;
  proceedingId: string;
}): Promise<IpOppositionOpponentWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opponent-workflow`,
  );
}

export async function fetchIpOppositionSharedWorkflow(input: {
  docketId: string;
  proceedingId: string;
}): Promise<IpOppositionSharedWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-shared-workflow`,
  );
}

export async function recordIpOppositionSharedAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  responsibleMembershipId: string;
  actionKind:
    | "deadline_extended"
    | "further_evidence_leave_recorded"
    | "evidence_package_recorded"
    | "hearing_preparation_recorded"
    | "post_hearing_note_recorded"
    | "order_recorded"
    | "appeal_linked"
    | "scope_review_recorded"
    | "translation_recorded"
    | "hearing_notice_recorded"
    | "adjournment_recorded"
    | "written_arguments_recorded"
    | "attendance_recorded"
    | "security_for_costs_recorded"
    | "disposition_review_recorded"
    | "madrid_designation_link_recorded";
  sourceReference: string;
  effectiveAt: string;
  reason: string;
  authorizedConfirmation: string;
  evidenceRefs: string[];
  documentRefs?: string[];
  acknowledgeBackdated?: boolean;
  deadlineExtension?: Record<string, unknown> | null;
  furtherEvidenceLeave?: Record<string, unknown> | null;
  evidencePackage?: Record<string, unknown> | null;
  hearingPreparation?: Record<string, unknown> | null;
  orderDetails?: Record<string, unknown> | null;
  appealLink?: Record<string, unknown> | null;
  scopeReview?: Record<string, unknown> | null;
  translation?: Record<string, unknown> | null;
  hearingNotice?: Record<string, unknown> | null;
  adjournment?: Record<string, unknown> | null;
  writtenArguments?: Record<string, unknown> | null;
  attendance?: Record<string, unknown> | null;
  securityForCosts?: Record<string, unknown> | null;
  dispositionReview?: Record<string, unknown> | null;
  madridDesignation?: Record<string, unknown> | null;
}): Promise<IpOppositionSharedWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-shared-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        source: "manual",
        source_reference: input.sourceReference,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        authorized_confirmation: input.authorizedConfirmation,
        evidence_refs: input.evidenceRefs,
        document_refs: input.documentRefs ?? [],
        acknowledged_exception_codes: input.acknowledgeBackdated
          ? ["backdated_recalculation_review_required"]
          : [],
        deadline_extension: input.deadlineExtension ?? null,
        further_evidence_leave: input.furtherEvidenceLeave ?? null,
        evidence_package: input.evidencePackage ?? null,
        hearing_preparation: input.hearingPreparation ?? null,
        order_details: input.orderDetails ?? null,
        appeal_link: input.appealLink ?? null,
        scope_review: input.scopeReview ?? null,
        translation: input.translation ?? null,
        hearing_notice: input.hearingNotice ?? null,
        adjournment: input.adjournment ?? null,
        written_arguments: input.writtenArguments ?? null,
        attendance: input.attendance ?? null,
        security_for_costs: input.securityForCosts ?? null,
        disposition_review: input.dispositionReview ?? null,
        madrid_designation: input.madridDesignation ?? null,
      },
    },
  );
}

export async function createIpOppositionIdentifier(input: {
  docketId: string;
  proceedingId: string;
  rawValue: string;
  office: string;
  jurisdiction: string;
  source: string;
  effectiveFrom: string;
}): Promise<{ identifier: IpIdentifier; duplicate_candidates: IpIdentifier[] }> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(input.docketId)}/identifiers`, {
    method: "POST",
    body: {
      identifier_kind: "opposition",
      raw_value: input.rawValue,
      office: input.office,
      jurisdiction: input.jurisdiction,
      source: input.source,
      effective_from: input.effectiveFrom,
      is_primary: true,
      proceeding_id: input.proceedingId,
    },
  });
}

export async function proposeIpOppositionApplicantDeadline(input: {
  docketId: string;
  proceedingId: string;
  workflowStage: "counterstatement_due" | "applicant_evidence_due";
  triggerEventId: string;
  ruleVersionId: string;
  calendarVersionId: string;
  baseDate: string | null;
  certainty: "certain" | "uncertain" | "conflicting" | "unknown";
}): Promise<IpOppositionApplicantWorkflow["deadlines"][number]> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/applicant-deadlines`,
    {
      method: "POST",
      body: {
        workflow_stage: input.workflowStage,
        trigger_event_id: input.triggerEventId,
        rule_version_id: input.ruleVersionId,
        calendar_version_id: input.calendarVersionId,
        base_date: input.baseDate,
        base_date_certainty: input.certainty,
        date_precision: "date",
        is_critical: true,
      },
    },
  );
}

export async function recordIpOppositionApplicantAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  responsibleMembershipId: string;
  actionKind:
    | "counterstatement_filed"
    | "counterstatement_served"
    | "applicant_evidence_decision";
  sourceReference: string;
  effectiveAt: string;
  reason: string;
  filingReference?: string | null;
  filedOn?: string | null;
  verification?: Record<string, unknown> | null;
  service?: Record<string, unknown> | null;
  evidenceElection?: "file_evidence" | "rely_on_pleaded_facts" | null;
  evidenceRefs?: string[];
  documentRefs?: string[];
}): Promise<IpOppositionApplicantWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/applicant-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        source: "manual",
        source_reference: input.sourceReference,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        filing_reference: input.filingReference ?? null,
        filed_on: input.filedOn ?? null,
        verification: input.verification ?? null,
        service: input.service ?? null,
        evidence_election: input.evidenceElection ?? null,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
      },
    },
  );
}

export async function proposeIpOppositionOpponentDeadline(input: {
  docketId: string;
  proceedingId: string;
  workflowStage: "notice_filing_due" | "opponent_evidence_due" | "reply_evidence_due";
  triggerEventId: string;
  ruleVersionId: string;
  calendarVersionId: string;
  baseDate: string | null;
  certainty: "certain" | "uncertain" | "conflicting" | "unknown";
}): Promise<IpOppositionOpponentWorkflow["deadlines"][number]> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opponent-deadlines`,
    {
      method: "POST",
      body: {
        workflow_stage: input.workflowStage,
        trigger_event_id: input.triggerEventId,
        rule_version_id: input.ruleVersionId,
        calendar_version_id: input.calendarVersionId,
        base_date: input.baseDate,
        base_date_certainty: input.certainty,
        date_precision: "date",
        is_critical: true,
      },
    },
  );
}

export async function recordIpOppositionOpponentAction(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  responsibleMembershipId: string;
  actionKind:
    | "watch_hit_closed"
    | "client_instruction_escalated"
    | "notice_filed"
    | "notice_filing_rejected"
    | "notice_refiled"
    | "notice_served"
    | "opponent_evidence_decision"
    | "reply_evidence_decision";
  sourceReference: string;
  effectiveAt: string;
  reason: string;
  filingReference?: string | null;
  filedOn?: string | null;
  verification?: Record<string, unknown> | null;
  service?: Record<string, unknown> | null;
  evidenceElection?: "file_evidence" | "rely_on_pleaded_facts" | "file_reply_evidence" | "no_reply_evidence" | null;
  rejectionReference?: string | null;
  correctiveDueOn?: string | null;
  escalationReference?: string | null;
  escalationDueOn?: string | null;
  evidenceRefs?: string[];
  documentRefs?: string[];
}): Promise<IpOppositionOpponentWorkflow> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opponent-actions`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        action_kind: input.actionKind,
        source: "manual",
        source_reference: input.sourceReference,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        filing_reference: input.filingReference ?? null,
        filed_on: input.filedOn ?? null,
        verification: input.verification ?? null,
        service: input.service ?? null,
        evidence_election: input.evidenceElection ?? null,
        rejection_reference: input.rejectionReference ?? null,
        corrective_due_on: input.correctiveDueOn ?? null,
        escalation_reference: input.escalationReference ?? null,
        escalation_due_on: input.escalationDueOn ?? null,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
      },
    },
  );
}

export async function saveIpOppositionWorkspace(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  expectedProfileEventId?: string | null;
  source: "manual" | "registry" | "integration" | "system";
  sourceReference?: string | null;
  sourceNoticeReference?: string | null;
  sourceNoticeDocumentRef?: string | null;
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  applicableRuleVersion: string;
  forum: string;
  clientInstructionState: "pending" | "confirmed" | "not_required";
  clientInstructionReference?: string | null;
  limitationDate?: string | null;
  parties: Array<{
    role: "applicant" | "opponent" | "agent" | "counsel";
    party_name: string;
    source: string;
  }>;
  grounds: IpOppositionGround[];
  challengedScope: Array<{ class_number: number; goods_services_segment: string }>;
  reliedOnRights: IpOppositionProfile["relied_on_rights"];
  service: IpOppositionProfile["service"];
  evidenceRefs?: string[];
  documentRefs?: string[];
}): Promise<IpOppositionWorkspace> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/opposition-workspace`,
    {
      method: "PUT",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        expected_profile_event_id: input.expectedProfileEventId ?? null,
        source: input.source,
        source_reference: input.sourceReference ?? null,
        source_notice_reference: input.sourceNoticeReference ?? null,
        source_notice_document_ref: input.sourceNoticeDocumentRef ?? null,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        applicable_rule_version: input.applicableRuleVersion,
        forum: input.forum,
        client_instruction_state: input.clientInstructionState,
        client_instruction_reference: input.clientInstructionReference ?? null,
        limitation_date: input.limitationDate ?? null,
        parties: input.parties,
        grounds: input.grounds,
        challenged_scope: input.challengedScope,
        relied_on_rights: input.reliedOnRights,
        service: input.service,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
      },
    },
  );
}

export async function transitionIpOppositionStage(input: {
  docketId: string;
  proceedingId: string;
  lifecycleVersion: number;
  proceedingVersion: number;
  toStage: string;
  transitionKind?: "normal" | "skipped" | "waived" | "extended" | "superseded";
  source?: "manual" | "registry" | "integration" | "system";
  sourceReference?: string | null;
  effectiveAt: string;
  responsibleMembershipId: string;
  reason: string;
  authorityReference?: string | null;
  evidenceRefs?: string[];
  documentRefs?: string[];
  outcome?: string | null;
  outcomeEffectiveDate?: string | null;
  authorizedConfirmation?: string | null;
}): Promise<{ proceeding: IpProceeding; event: IpDocketEvent }> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/proceedings/${encodeURIComponent(input.proceedingId)}/stage`,
    {
      method: "POST",
      body: {
        expected_lifecycle_version: input.lifecycleVersion,
        expected_proceeding_version: input.proceedingVersion,
        to_stage: input.toStage,
        transition_kind: input.transitionKind ?? "normal",
        source: input.source ?? "manual",
        source_reference: input.sourceReference ?? null,
        effective_at: input.effectiveAt,
        responsible_membership_id: input.responsibleMembershipId,
        reason: input.reason,
        authority_reference: input.authorityReference ?? null,
        evidence_refs: input.evidenceRefs ?? [],
        document_refs: input.documentRefs ?? [],
        outcome: input.outcome ?? null,
        outcome_effective_date: input.outcomeEffectiveDate ?? null,
        authorized_confirmation: input.authorizedConfirmation ?? null,
      },
    },
  );
}

/**
 * The WIPO Nice class catalogue: the only source of selectable classes.
 * Without `edition` the server returns the edition in force; with one it
 * returns that held edition, for example the edition a class row recorded.
 */
export async function fetchIpNiceClasses(edition?: string): Promise<IpNiceClassCatalogue> {
  const data = await apiRequest<unknown>(
    edition ? `/api/ip/nice-classes?edition=${encodeURIComponent(edition)}` : "/api/ip/nice-classes",
  );
  return ipNiceClassCatalogue.parse(data);
}

/** The mark kinds TrademarkParticularPayload.mark_kind accepts. */
export const TRADEMARK_MARK_KINDS = [
  "word", "device", "composite", "label", "colour", "shape", "sound", "other",
] as const;
export type TrademarkMarkKind = (typeof TRADEMARK_MARK_KINDS)[number];

export async function createManualTrademarkApplication(input: {
  title: string;
  matterId?: string | null;
  restricted: boolean;
  assetTitle: string;
  jurisdiction: string;
  office: string;
  filingPhase: "draft" | "pre_filing" | "filed";
  sourcePendingIdentifierAllocation: boolean;
  applicationNumber?: string | null;
  identifierSource: string;
  identifierEffectiveFrom: string;
  markKind: TrademarkMarkKind;
  markText: string;
  /** One row per Nice class, validated against `niceEdition` (BUG-002). */
  classes: Array<{ classNumber: number; specification: string }>;
  /** Edition of the catalogue the classes were chosen from (GET /api/ip/nice-classes). */
  niceEdition: string;
  applicantName: string;
  evidenceReference: string;
}): Promise<{
  docket: IpDocket;
  asset: IpAsset;
  application: TrademarkApplication;
  identifier: IpIdentifier | null;
  duplicate_candidates: IpIdentifier[];
}> {
  return apiRequest("/api/ip/trademark-applications/manual", {
    method: "POST",
    body: {
      title: input.title,
      matter_id: input.matterId ?? null,
      restricted: input.restricted,
      asset_title: input.assetTitle,
      jurisdiction: input.jurisdiction,
      office: input.office,
      filing_phase: input.filingPhase,
      source_pending_identifier_allocation: input.sourcePendingIdentifierAllocation,
      application_number: input.applicationNumber
        ? {
            raw_value: input.applicationNumber,
            source: input.identifierSource,
            effective_from: input.identifierEffectiveFrom,
            is_primary: true,
          }
        : null,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: input.markKind,
        representation: {
          text: input.markText,
          evidence_reference: input.evidenceReference,
        },
        classes: input.classes.map((row) => ({
          class_number: row.classNumber,
          specification: row.specification,
          nice_edition: input.niceEdition,
        })),
        use_priority: null,
        parties: [{ role: "applicant", name: input.applicantName }],
        agent: null,
        filing_manifest: [
          {
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: input.evidenceReference,
          },
        ],
      },
    },
  });
}

export async function previewIpIdentifierDuplicates(
  docketId: string,
  identifierId: string,
): Promise<IpDuplicatePreview> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/identifiers/${encodeURIComponent(identifierId)}/duplicates`,
  );
}

export async function resolveIpIdentifierDuplicate(input: {
  docketId: string;
  identifierId: string;
  decision: "distinct" | "supersede";
  decisionToken: string;
  reason: string;
  supersededByIdentifierId?: string | null;
}): Promise<{
  identifier: IpIdentifier;
  decision: string;
  resolved_candidate_ids: string[];
}> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/identifiers/${encodeURIComponent(input.identifierId)}/reconcile`,
    {
      method: "POST",
      body: {
        decision: input.decision,
        decision_token: input.decisionToken,
        reason: input.reason,
        superseded_by_identifier_id: input.supersededByIdentifierId ?? null,
      },
    },
  );
}

export async function correctIpIdentifier(input: {
  docketId: string;
  identifier: IpIdentifier;
  rawValue: string;
  reason: string;
  effectiveFrom: string;
}): Promise<{ identifier: IpIdentifier; duplicate_candidates: IpIdentifier[] }> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/identifiers/${encodeURIComponent(input.identifier.id)}/corrections`,
    {
      method: "POST",
      body: {
        identifier_kind: input.identifier.identifier_kind,
        raw_value: input.rawValue,
        office: input.identifier.office,
        jurisdiction: input.identifier.jurisdiction,
        source: "manual_correction",
        effective_from: input.effectiveFrom,
        is_primary: input.identifier.is_primary,
        application_id: input.identifier.application_id,
        proceeding_id: input.identifier.proceeding_id,
        supersedes_identifier_id: input.identifier.id,
        correction_reason: input.reason,
      },
    },
  );
}

export async function updateTrademarkApplicationPhase(input: {
  applicationId: string;
  expectedVersion: number;
  filingPhase: "draft" | "pre_filing" | "filed";
  sourcePendingIdentifierAllocation: boolean;
}): Promise<TrademarkApplication> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-phase`,
    {
      method: "PATCH",
      body: {
        expected_version: input.expectedVersion,
        filing_phase: input.filingPhase,
        source_pending_identifier_allocation: input.sourcePendingIdentifierAllocation,
      },
    },
  );
}

export type IpFilingPreparationKind = "submitted" | "fee_paid" | "resubmitted";
export type IpFilingConfirmationKind =
  | "acknowledgement_received"
  | "defect_recorded"
  | "rejected"
  | "accepted";
export type IpFilingTransactionKind = IpFilingPreparationKind | IpFilingConfirmationKind;

/** One appended filing fact (`ip_filing_transactions`); the filed phase comes only from `accepted`. */
export type IpFilingTransaction = {
  id: string;
  company_id: string;
  docket_id: string;
  application_id: string;
  transaction_kind: IpFilingTransactionKind;
  attempt_key: string;
  idempotency_key: string;
  related_transaction_id: string | null;
  filing_event_id: string | null;
  external_reference: string;
  evidence_reference: string;
  occurred_at: string;
  authorized_confirmation: string | null;
  details_json: Record<string, unknown>;
  recorded_by_membership_id: string;
  created_at: string;
};

export type IpFilingTransactionList = {
  application_id: string;
  transactions: IpFilingTransaction[];
};

export type IpFilingTransactionMutation = {
  application: TrademarkApplication;
  transaction: IpFilingTransaction;
  event: unknown | null;
  idempotent_replay: boolean;
};

type IpFilingTransactionCommon = {
  applicationId: string;
  expectedLifecycleVersion: number;
  expectedApplicationVersion: number;
  attemptKey: string;
  idempotencyKey: string;
  relatedTransactionId: string | null;
  externalReference: string;
  evidenceReference: string;
  /** ISO-8601 with an offset; the API rejects a naive time. */
  occurredAt: string;
};

function ipFilingTransactionBody(input: IpFilingTransactionCommon) {
  return {
    expected_lifecycle_version: input.expectedLifecycleVersion,
    expected_application_version: input.expectedApplicationVersion,
    attempt_key: input.attemptKey,
    idempotency_key: input.idempotencyKey,
    related_transaction_id: input.relatedTransactionId,
    external_reference: input.externalReference,
    evidence_reference: input.evidenceReference,
    occurred_at: input.occurredAt,
  };
}

export async function fetchIpFilingTransactions(applicationId: string): Promise<IpFilingTransactionList> {
  return apiRequest(`/api/ip/applications/${encodeURIComponent(applicationId)}/filing-transactions`);
}

export async function recordIpFilingPreparation(
  input: IpFilingTransactionCommon & { transactionKind: IpFilingPreparationKind },
): Promise<IpFilingTransactionMutation> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-transactions/preparation`,
    {
      method: "POST",
      body: { ...ipFilingTransactionBody(input), transaction_kind: input.transactionKind },
    },
  );
}

export async function recordIpFilingConfirmation(
  input: IpFilingTransactionCommon & {
    transactionKind: IpFilingConfirmationKind;
    authorizedConfirmation: string | null;
    documentRefs: string[];
    formRefs: string[];
    feeEvidenceRefs: string[];
    approvalReference: string | null;
  },
): Promise<IpFilingTransactionMutation> {
  return apiRequest(
    `/api/ip/applications/${encodeURIComponent(input.applicationId)}/filing-transactions/confirmation`,
    {
      method: "POST",
      body: {
        ...ipFilingTransactionBody(input),
        transaction_kind: input.transactionKind,
        authorized_confirmation: input.authorizedConfirmation,
        document_refs: input.documentRefs,
        form_refs: input.formRefs,
        fee_evidence_refs: input.feeEvidenceRefs,
        approval_reference: input.approvalReference,
      },
    },
  );
}

export async function fetchIpProsecutionWorkspace(
  docketId: string,
): Promise<IpProsecutionWorkspace> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/prosecution`);
}

function ipDocketEventBody(input: IpDocketEventInput) {
  return {
    expected_lifecycle_version: input.lifecycleVersion,
    expected_application_version: input.applicationVersion ?? null,
    application_id: input.applicationId ?? null,
    event_kind: input.eventKind,
    source: input.source ?? "manual",
    source_reference: input.sourceReference ?? null,
    effective_at: input.effectiveAt,
    responsible_membership_id: input.responsibleMembershipId,
    reason: input.reason,
    evidence_refs: input.evidenceRefs,
    document_refs: input.documentRefs,
    candidate_status: input.candidateStatus ?? "confirmed",
    supersedes_event_id: input.supersedesEventId ?? null,
    correction_reason: input.correctionReason ?? null,
    reconciles_event_id: input.reconcilesEventId ?? null,
    reconciliation_decision: input.reconciliationDecision ?? null,
    acknowledged_exception_codes: input.acknowledgedExceptionCodes ?? [],
    correspondence: input.correspondence ?? null,
    payload: { deadlines_confirmed: false },
  };
}

export async function previewIpDocketEvent(
  docketId: string,
  input: IpDocketEventInput,
): Promise<IpDocketEventPreview> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/events/preview`, {
    method: "POST",
    body: ipDocketEventBody(input),
  });
}

export async function appendIpDocketEvent(
  docketId: string,
  input: IpDocketEventInput,
): Promise<IpDocketEvent> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/events`, {
    method: "POST",
    body: ipDocketEventBody(input),
  });
}

function ipLifecycleBody(input: IpLifecycleInput) {
  return {
    expected_lifecycle_version: input.lifecycleVersion,
    to_status: input.toStatus,
    effective_at: input.effectiveAt,
    reason: input.reason,
    outcome: input.outcome,
    source: "manual_review",
    evidence_ref: input.evidenceRef,
    successor_docket_id: input.successorDocketId ?? null,
    acknowledged_exception_codes: input.acknowledgedExceptionCodes ?? [],
    second_approver_membership_id: input.secondApproverMembershipId ?? null,
    client_report_handling: input.toStatus === "transferred" ? "successor" : "retain",
    linked_matter_handling: input.linkedMatterHandling,
  };
}

export async function previewIpDocketLifecycle(
  docketId: string,
  input: IpLifecycleInput,
): Promise<IpLifecyclePreview> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/lifecycle/preview`, {
    method: "POST",
    body: ipLifecycleBody(input),
  });
}

export async function transitionIpDocketLifecycle(
  docketId: string,
  input: IpLifecycleInput,
): Promise<IpLifecycleTransition> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/lifecycle`, {
    method: "POST",
    body: ipLifecycleBody(input),
  });
}

export async function createIpDocket(input: {
  title: string;
  matterId?: string | null;
  primaryIdentifier?: string | null;
  restricted?: boolean;
  markText: string;
  classNumber: number;
  specification: string;
  applicantName: string;
  evidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest("/api/ip/dockets", {
    method: "POST",
    body: {
      title: input.title,
      matter_id: input.matterId ?? null,
      primary_identifier: input.primaryIdentifier ?? null,
      restricted: input.restricted ?? false,
      particulars: {
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: "word",
        representation: {
          text: input.markText,
          evidence_reference: input.evidenceReference,
        },
        classes: [
          { class_number: input.classNumber, specification: input.specification },
        ],
        use_priority: null,
        parties: [{ role: "applicant", name: input.applicantName }],
        agent: null,
        filing_manifest: [
          {
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: input.evidenceReference,
          },
        ],
      },
    },
  });
}

export async function createIpDeadlineIncident(input: {
  docketId: string;
  severity: "low" | "medium" | "high" | "critical";
  summary: string;
  defectScope: "record_specific" | "shared_rule" | "shared_source" | "platform_wide";
  defectFingerprint: string;
  sourceReference: string;
  killSwitchFeatures: string[];
  killSwitchEvidenceReference: string | null;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents`,
    {
      method: "POST",
      body: {
        severity: input.severity,
        summary: input.summary,
        impact: { affected_rights: [], assessment: "pending_human_review" },
        defect_scope: input.defectScope,
        defect_fingerprint: input.defectFingerprint,
        evidence_snapshot: {
          source_refs: [input.sourceReference],
          calculation_version_refs: [],
          rule_version_refs: [],
          calendar_version_refs: [],
          message_refs: [],
          provider_event_refs: [],
          audit_refs: [],
        },
        kill_switch_features: input.killSwitchFeatures,
        kill_switch_evidence_reference: input.killSwitchEvidenceReference,
      },
    },
  );
}

export async function recordIpDeadlineIncidentAction(input: {
  docketId: string;
  incidentId: string;
  actionType: "containment" | "corrective_task" | "filing" | "external_advice" | "prevention";
  actionStatus: "planned" | "completed" | "not_available";
  actionReference: string;
  details: string;
  evidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/actions`,
    {
      method: "POST",
      body: {
        action_type: input.actionType,
        action_status: input.actionStatus,
        action_reference: input.actionReference,
        details: input.details,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function recordIpDeadlineIncidentImpact(input: {
  docketId: string;
  incidentId: string;
  recordType: string;
  recordReference: string;
  relationship: string;
  assessment: "affected" | "not_affected" | "pending";
  scanMethod: string;
  evidenceReference: string;
  complete: boolean;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/impact-scan`,
    {
      method: "POST",
      body: {
        complete: input.complete,
        items: [{
          record_type: input.recordType,
          record_reference: input.recordReference,
          relationship: input.relationship,
          assessment: input.assessment,
          scan_method: input.scanMethod,
          evidence_reference: input.evidenceReference,
        }],
      },
    },
  );
}

export async function decideIpDeadlineIncidentNotification(input: {
  docketId: string;
  incidentId: string;
  recipientType: "client" | "insurer" | "regulator" | "court" | "external_counsel";
  recipientReference: string;
  decision: "pending" | "notify" | "do_not_notify" | "not_applicable";
  rationale: string;
  approvalEvidenceReference: string;
  communicationReference: string | null;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/notification-decisions`,
    {
      method: "POST",
      body: {
        recipient_type: input.recipientType,
        recipient_reference: input.recipientReference,
        decision: input.decision,
        rationale: input.rationale,
        approval_evidence_reference: input.approvalEvidenceReference,
        communication_reference: input.communicationReference,
      },
    },
  );
}

export async function resolveIpDeadlineIncident(input: {
  docketId: string;
  incidentId: string;
  outcome: "verified" | "disproved";
  correctiveAction: string;
  rootCause: string;
  preventiveAction: string;
  resolutionEvidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/verify`,
    {
      method: "POST",
      body: {
        outcome: input.outcome,
        corrective_action: input.correctiveAction,
        root_cause: input.rootCause,
        preventive_action: input.preventiveAction,
        resolution_evidence_reference: input.resolutionEvidenceReference,
      },
    },
  );
}

export async function releaseIpIncidentKillSwitch(input: {
  docketId: string;
  incidentId: string;
  featureId: string;
  expectedVersion: number;
  releaseReason: string;
  releaseEvidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/deadline-incidents/`
      + `${encodeURIComponent(input.incidentId)}/kill-switches/`
      + `${encodeURIComponent(input.featureId)}/release`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        release_reason: input.releaseReason,
        release_evidence_reference: input.releaseEvidenceReference,
      },
    },
  );
}

export type IpAccessSubjectType = "membership" | "team";
export type IpAccessChangeAction =
  | "set_restricted"
  | "grant"
  | "revoke_grant"
  | "add_wall"
  | "revoke_wall";

export type IpAccessGrant = {
  id: string;
  subject_type: IpAccessSubjectType;
  subject_id: string;
  subject_label: string;
  access_level: "member";
  reason: string | null;
  effective_from: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  granted_by_membership_id: string | null;
  revoked_by_membership_id: string | null;
  record_version: number;
  created_at: string;
};

export type IpEthicalWall = {
  id: string;
  subject_type: IpAccessSubjectType;
  subject_id: string;
  subject_label: string;
  reason: string | null;
  effective_from: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_by_membership_id: string | null;
  revoked_by_membership_id: string | null;
  record_version: number;
  created_at: string;
};

export type IpAccessPanel = {
  docket_id: string;
  docket_title: string;
  restricted: boolean;
  access_policy_version: number;
  linked_matter_id: string | null;
  grants: IpAccessGrant[];
  walls: IpEthicalWall[];
  active_internal_membership_count: number;
  queued_delivery_count: number;
  excluded_persistence: string[];
};

export type IpAccessChangeInput = {
  action: IpAccessChangeAction;
  expectedAccessPolicyVersion: number;
  reason: string;
  subjectType?: IpAccessSubjectType | null;
  subjectId?: string | null;
  grantId?: string | null;
  wallId?: string | null;
  restricted?: boolean | null;
  effectiveFrom?: string | null;
  expiresAt?: string | null;
};

export type IpAccessPreview = {
  docket_id: string;
  access_policy_version: number;
  action: IpAccessChangeAction;
  preview_token: string;
  affected_memberships: Array<{
    membership_id: string;
    label: string;
    before_visible: boolean;
    after_visible: boolean;
    linked_matter_visible: boolean | null;
  }>;
  visibility_gain_count: number;
  visibility_loss_count: number;
  queued_delivery_recheck_count: number;
  document_count: number;
  linked_matter_id: string | null;
  linked_matter_mismatch: boolean;
  warnings: string[];
  requires_step_up: true;
};

export type IpAccessChangeResult = {
  action: IpAccessChangeAction;
  invalidation_operation_id: string;
  visibility_gain_count: number;
  visibility_loss_count: number;
  queued_delivery_recheck_count: number;
  panel: IpAccessPanel;
};

function ipAccessChangeBody(input: IpAccessChangeInput) {
  return {
    action: input.action,
    expected_access_policy_version: input.expectedAccessPolicyVersion,
    reason: input.reason,
    subject_type: input.subjectType ?? null,
    subject_id: input.subjectId ?? null,
    grant_id: input.grantId ?? null,
    wall_id: input.wallId ?? null,
    restricted: input.restricted ?? null,
    effective_from: input.effectiveFrom ?? null,
    expires_at: input.expiresAt ?? null,
  };
}

export async function fetchIpAccessPanel(docketId: string): Promise<IpAccessPanel> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/access`);
}

export async function previewIpAccessChange(
  docketId: string,
  input: IpAccessChangeInput,
): Promise<IpAccessPreview> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/access/preview`, {
    method: "POST",
    body: ipAccessChangeBody(input),
  });
}

export async function applyIpAccessChange(
  docketId: string,
  input: IpAccessChangeInput,
  previewToken: string,
): Promise<IpAccessChangeResult> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/access/apply`, {
    method: "POST",
    body: { ...ipAccessChangeBody(input), preview_token: previewToken },
  });
}

export async function addIpTitleInterest(
  docketId: string,
  input: {
    interestType: "ownership" | "assignment" | "licence" | "encumbrance" | "security";
    partyName: string;
    effectiveFrom: string;
    evidenceReference: string;
  },
): Promise<IpDocket> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/title-interests`, {
    method: "POST",
    body: {
      interest_type: input.interestType,
      party_name: input.partyName,
      effective_from: input.effectiveFrom,
      evidence_reference: input.evidenceReference,
      recordal_status: "not_required",
    },
  });
}

export async function addIpCostItem(
  docketId: string,
  input: {
    category: "official_fee" | "professional_fee" | "associate_fee" | "disbursement" | "other";
    description: string;
    amountMinor: number;
    /** The currency the cost was incurred in. Keep it the original — a
     * conversion is recorded through the `fx*`/`base*` fields, never by
     * overwriting this. */
    currency?: string;
    evidenceReference: string;
    billingLinkType?: "invoice" | "invoice_line_item" | "time_entry" | null;
    billingLinkId?: string | null;
    billable?: boolean;
    costNature?: "actual" | "estimate";
    rateConfidential?: boolean;
    fxRate?: string | null;
    fxRateSource?: string | null;
    fxConvertedAt?: string | null;
    baseAmountMinor?: number | null;
    baseCurrency?: string | null;
  },
): Promise<IpDocket> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/cost-items`, {
    method: "POST",
    body: {
      category: input.category,
      description: input.description,
      amount_minor: input.amountMinor,
      currency: input.currency ?? "INR",
      evidence_reference: input.evidenceReference,
      billing_link_type: input.billingLinkType ?? null,
      billing_link_id: input.billingLinkId ?? null,
      billable: input.billable ?? true,
      cost_nature: input.costNature ?? "actual",
      rate_confidential: input.rateConfidential ?? false,
      fx_rate: input.fxRate ?? null,
      fx_rate_source: input.fxRateSource ?? null,
      fx_converted_at: input.fxConvertedAt ?? null,
      base_amount_minor: input.baseAmountMinor ?? null,
      base_currency: input.baseCurrency ?? null,
    },
  });
}

export async function correctIpCostItem(
  docketId: string,
  costItemId: string,
  input: {
    action: "void" | "supersede";
    reason: string;
    correctionEvidenceReference: string;
    replacement?: Parameters<typeof addIpCostItem>[1] | null;
  },
): Promise<IpDocket> {
  const replacement = input.replacement;
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/cost-items/${encodeURIComponent(costItemId)}/corrections`,
    {
      method: "POST",
      body: {
        action: input.action,
        reason: input.reason,
        evidence_reference: input.correctionEvidenceReference,
        replacement: replacement
          ? {
              category: replacement.category,
              description: replacement.description,
              amount_minor: replacement.amountMinor,
              currency: replacement.currency ?? "INR",
              evidence_reference: replacement.evidenceReference,
              billing_link_type: replacement.billingLinkType ?? null,
              billing_link_id: replacement.billingLinkId ?? null,
              billable: replacement.billable ?? true,
              cost_nature: replacement.costNature ?? "actual",
              rate_confidential: replacement.rateConfidential ?? false,
              fx_rate: replacement.fxRate ?? null,
              fx_rate_source: replacement.fxRateSource ?? null,
              fx_converted_at: replacement.fxConvertedAt ?? null,
              base_amount_minor: replacement.baseAmountMinor ?? null,
              base_currency: replacement.baseCurrency ?? null,
            }
          : null,
      },
    },
  );
}

export async function discoverIpEvidence(docketId: string): Promise<{
  candidates: IpEvidenceCandidate[];
  discovered_count: number;
  duplicate_count: number;
}> {
  return apiRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}/evidence/discover`, {
    method: "POST",
  });
}

export async function reviewIpEvidenceCandidate(input: {
  docketId: string;
  candidate: IpEvidenceCandidate;
  action: "accept" | "reject";
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/evidence/${encodeURIComponent(input.candidate.id)}/review`,
    {
      method: "POST",
      body: {
        expected_status: input.candidate.status,
        action: input.action,
        link_kind: input.action === "accept" ? input.candidate.suggested_link_kind : null,
        accepted_effect: input.action === "accept" ? "linked_to_ip_docket" : null,
      },
    },
  );
}

export type IpDailyDocketQueue = {
  membership_id: string;
  label: string;
  active: boolean;
  capacity_state: "available" | "unavailable";
  // Null means the source was stale and the number is unknown. It must never
  // be rendered as zero: unknown work is not no work (UJ-50-EXC-03).
  assigned_count: number | null;
  critical_count: number | null;
  unacknowledged_count: number | null;
};

export type IpDailyDocketEscalation = {
  coverage_id: string;
  docket_id: string;
  reason: "owner_inactive" | "unacknowledged_critical" | "unowned";
  critical: boolean;
  escalate_to_membership_id: string | null;
};

export type IpDailyDocket = {
  generated_at: string;
  filters: Record<string, unknown>;
  stale_sources: string[];
  counts_are_complete: boolean;
  queues: IpDailyDocketQueue[];
  escalations: IpDailyDocketEscalation[];
};

export async function fetchIpDailyDocket(input?: {
  team?: string | null;
  staleSources?: string[];
}): Promise<IpDailyDocket> {
  const params = new URLSearchParams();
  if (input?.team) params.set("team", input.team);
  for (const source of input?.staleSources ?? []) params.append("stale_source", source);
  const query = params.toString();
  return apiRequest(`/api/ip/daily-docket${query ? `?${query}` : ""}`);
}

export type IpReportKind =
  | "portfolio_register"
  | "application_status"
  | "opposition_status"
  | "deadline_control"
  | "renewal"
  | "watch"
  | "workload"
  | "data_quality"
  | "integration_freshness";

export type IpReportDefinition = {
  key: IpReportKind;
  schema_version: string;
  canonical_sources: string[];
  synchronous_preview: boolean;
  background_execution: boolean;
  scheduled_delivery: boolean;
};

export type IpReportFoundationContract = {
  contract_version: "iplf-038b-v1";
  persistence: "none";
  execution_mode: "synchronous";
  artifact_storage: "none";
  delivery: "not_available";
  audience: "internal";
  hidden_restricted_count_policy: "omit_without_count";
  definitions: IpReportDefinition[];
};

export type IpReportPreview = {
  report_kind: IpReportKind;
  schema_version: string;
  generated_at: string;
  timezone: "UTC";
  audience: "internal";
  confidentiality: "internal" | "restricted";
  filters: Record<string, unknown>;
  freshness: {
    status: "current" | "mixed" | "unavailable";
    generated_at: string;
    source_cutoffs: Record<string, string | null>;
    unavailable_sources: string[];
  };
  hidden_restricted_count_policy: "omit_without_count";
  row_count: number;
  truncated: boolean;
  summary: Record<string, unknown>;
  rows: Record<string, unknown>[];
  snapshot_sha256: string;
};

export async function fetchIpReportFoundation(): Promise<IpReportFoundationContract> {
  return apiRequest("/api/ip/reports/foundation-contract");
}

export async function previewIpReport(input: {
  reportKind: IpReportKind;
  rowLimit: number;
  confidentiality: "internal" | "restricted";
  filters?: Record<string, unknown>;
  renewalStates?: string[];
}): Promise<IpReportPreview> {
  return apiRequest("/api/ip/reports/preview", {
    method: "POST",
    body: {
      report_kind: input.reportKind,
      row_limit: input.rowLimit,
      audience: "internal",
      confidentiality: input.confidentiality,
      filters: input.filters ?? {},
      renewal_states: input.renewalStates ?? [],
    },
  });
}

export type IpAssignedCoverage = {
  coverage_id: string;
  docket_id: string;
  docket_title: string;
  docket_identifier: string | null;
  deadline_title: string | null;
  due_on: string | null;
  days_until_due: number | null;
  critical: boolean;
  acknowledged: boolean;
  coverage_status: string;
  transfer_pending: boolean;
  reassignment_version: number;
};

export async function fetchIpAssignedCoverage(input?: {
  unacknowledgedOnly?: boolean;
}): Promise<{ coverages: IpAssignedCoverage[] }> {
  const query = input?.unacknowledgedOnly ? "?unacknowledged_only=true" : "";
  return apiRequest(`/api/ip/deadline-coverages/mine${query}`);
}

export type IpCoverageAcknowledgeOutcome = {
  coverage_id: string;
  acknowledged: boolean;
  reason:
    | "acknowledged"
    | "already_acknowledged"
    | "not_found"
    | "not_responsible"
    | "version_conflict"
    | "transfer_pending"
    | null;
  reassignment_version: number | null;
};

export async function bulkAcknowledgeIpCoverage(input: {
  coverageIds: string[];
  expectedVersions?: Record<string, number>;
}): Promise<{
  acknowledged_count: number;
  rejected_count: number;
  outcomes: IpCoverageAcknowledgeOutcome[];
}> {
  return apiRequest("/api/ip/deadline-coverages/bulk-acknowledge", {
    method: "POST",
    body: {
      coverage_ids: input.coverageIds,
      expected_versions: input.expectedVersions ?? {},
    },
  });
}

export type IpDocketQueue = {
  id: string;
  name: string;
  description: string | null;
  filters: Record<string, unknown>;
  team_id: string | null;
  owner_membership_id: string | null;
  scope: "team" | "personal";
  created_at: string;
  updated_at: string;
};

export async function fetchIpDocketQueues(): Promise<{ queues: IpDocketQueue[] }> {
  return apiRequest("/api/ip/docket-queues");
}

export async function saveIpDocketQueue(input: {
  name: string;
  description?: string | null;
  filters: Record<string, unknown>;
  teamId?: string | null;
}): Promise<IpDocketQueue> {
  return apiRequest("/api/ip/docket-queues", {
    method: "POST",
    body: {
      name: input.name,
      description: input.description ?? null,
      filters: input.filters,
      team_id: input.teamId ?? null,
    },
  });
}

export async function deleteIpDocketQueue(queueId: string): Promise<void> {
  await apiRequest(`/api/ip/docket-queues/${queueId}`, { method: "DELETE" });
}

export type IpCalendarDriftFinding = {
  sync_id: string;
  connection_id: string;
  membership_id: string | null;
  source_type: string;
  source_id: string;
  ip_docket_id: string | null;
  reconciliation_candidate_id: string | null;
  // "unknown" is a real outcome: the provider could not be read, so the
  // projection is unverified rather than confirmed correct.
  drift_status: "moved" | "missing" | "unknown";
  detail: string;
};

export async function checkIpCalendarDrift(): Promise<{
  checked_at: string;
  findings: IpCalendarDriftFinding[];
}> {
  return apiRequest("/api/ip/calendar-projections/drift-check", { method: "POST" });
}

export type IpCalendarReconciliationCandidate = {
  id: string;
  calendar_event_sync_id: string;
  calendar_connection_id: string;
  source_type: string;
  source_id: string;
  ip_docket_id: string | null;
  drift_status: "moved" | "missing" | "unknown";
  snapshot_schema_version: number;
  expected_snapshot: Record<string, unknown>;
  observed_snapshot: Record<string, unknown>;
  snapshot_sha256: string;
  status: "pending" | "accepted" | "rejected" | "superseded";
  detected_by_membership_id: string | null;
  decided_by_membership_id: string | null;
  decision_evidence_reference: string | null;
  decided_at: string | null;
  created_at: string;
};

export async function fetchIpCalendarReconciliationCandidates(input?: {
  includeResolved?: boolean;
  limit?: number;
}): Promise<{ candidates: IpCalendarReconciliationCandidate[]; total: number }> {
  const params = new URLSearchParams();
  if (input?.includeResolved) params.set("include_resolved", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  const query = params.size ? `?${params.toString()}` : "";
  return apiRequest(`/api/ip/calendar-projections/reconciliation-candidates${query}`);
}

export async function decideIpCalendarReconciliationCandidate(
  candidateId: string,
  input: {
    action: "accept" | "reject";
    evidenceReference: string;
    expectedSnapshotSha256: string;
  },
): Promise<IpCalendarReconciliationCandidate> {
  return apiRequest(
    `/api/ip/calendar-projections/reconciliation-candidates/${candidateId}/decision`,
    {
      method: "POST",
      body: {
        action: input.action,
        evidence_reference: input.evidenceReference,
        expected_snapshot_sha256: input.expectedSnapshotSha256,
      },
    },
  );
}

export type IpControlException = {
  docket_id: string;
  kind:
    "uncovered" | "inactive_owner" | "unprojected_calendar" | "open_incident";
  critical: boolean;
};

export type IpDocketControlReport = {
  generated_at: string;
  docket_count: number;
  ready_count: number;
  uncovered_deadline_count: number;
  open_incident_count: number;
  unprojected_calendar_count: number;
  inactive_coverage_count: number;
  /** Covers only the costs this reader may see; a confidential rate is
   * excluded rather than counted as zero. Read `withheld_cost_item_count`
   * before presenting this as a complete total. */
  total_cost_minor_by_currency: Record<string, number>;
  withheld_cost_item_count: number;
};

export type IpControlReviewSnapshot = {
  schema_version: 1 | 2;
  query_version: string;
  generated_at: string;
  timezone: string;
  filters: Record<string, unknown>;
  freshness: Record<string, unknown>;
  hidden_restricted_count_policy: "omit_without_count";
  included_records: Array<{
    docket_id: string;
    current_version: number;
    sha256: string;
  }>;
  report: IpDocketControlReport;
  mandatory_exceptions: IpControlException[];
  incompleteness_reasons: string[];
  review_policy: IpControlReviewPolicy | null;
  delta: IpControlReviewDelta | null;
};

export type IpControlReviewPolicy = {
  policy_version: string;
  required_signature_count: 1 | 2;
  required_sample_size: number;
  distinct_preparer_and_reviewer: boolean;
};

export type IpControlReviewDelta = {
  predecessor_review_id: string | null;
  predecessor_manifest_sha256: string | null;
  added_docket_ids: string[];
  removed_docket_ids: string[];
  changed_docket_ids: string[];
  added_exception_keys: string[];
  removed_exception_keys: string[];
};

export type IpControlReviewExceptionDecision = {
  docket_id: string;
  exception_kind: string;
  disposition: "resolved" | "annotated";
  annotation: string;
  evidence_reference: string;
  decided_by_membership_id: string;
  decided_at: string;
};

export type IpControlReviewSample = {
  docket_id: string;
  reviewer_membership_id: string;
  source_evidence_reference: string;
  calculation_evidence_reference: string;
  coverage_evidence_reference: string;
  notes: string | null;
  sampled_at: string;
};

export type IpControlReviewSignature = {
  signer_membership_id: string;
  signer_role: "preparer" | "reviewer";
  signer_label_snapshot: string;
  attestation: string;
  manifest_sha256: string;
  sequence: 1 | 2;
  signed_at: string;
};

export type IpControlReview = {
  id: string;
  generated_at: string;
  filters: Record<string, unknown>;
  freshness: Record<string, unknown>;
  completeness_status: string;
  incompleteness_reasons: string[];
  mandatory_exceptions: IpControlException[];
  query_version: string;
  manifest_sha256: string;
  export_status: string;
  export_error_redacted: string | null;
  signer_label_snapshot: string | null;
  signed_off_at: string | null;
  review_policy: IpControlReviewPolicy;
  predecessor_review_id: string | null;
  delta: IpControlReviewDelta;
  exception_decisions: IpControlReviewExceptionDecision[];
  reviewer_samples: IpControlReviewSample[];
  signatures: IpControlReviewSignature[];
  pending_exception_count: number;
  annotated_exception_count: number;
  signoff_status: "draft" | "awaiting_second_signature" | "signed";
  version: number;
  report: IpDocketControlReport;
  snapshot: IpControlReviewSnapshot;
};

export async function createIpControlReview(input: {
  filters?: Record<string, unknown>;
  staleSources?: string[];
  failedQueries?: string[];
}): Promise<IpControlReview> {
  return apiRequest("/api/ip/control-reviews", {
    method: "POST",
    body: {
      filters: input.filters ?? {},
      stale_sources: input.staleSources ?? [],
      failed_queries: input.failedQueries ?? [],
    },
  });
}

export async function fetchIpControlReviews(): Promise<{ reviews: IpControlReview[] }> {
  return apiRequest("/api/ip/control-reviews");
}

export async function decideIpControlReviewException(
  reviewId: string,
  docketId: string,
  exceptionKind: string,
  input: {
    expectedVersion: number;
    disposition: "resolved" | "annotated";
    annotation: string;
    evidenceReference: string;
  },
): Promise<IpControlReview> {
  return apiRequest(
    `/api/ip/control-reviews/${reviewId}/exceptions/${docketId}/${exceptionKind}/decision`,
    {
      method: "POST",
      body: {
        expected_version: input.expectedVersion,
        disposition: input.disposition,
        annotation: input.annotation,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function recordIpControlReviewSample(
  reviewId: string,
  input: {
    expectedVersion: number;
    docketId: string;
    sourceEvidenceReference: string;
    calculationEvidenceReference: string;
    coverageEvidenceReference: string;
    notes?: string | null;
  },
): Promise<IpControlReview> {
  return apiRequest(`/api/ip/control-reviews/${reviewId}/samples`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      docket_id: input.docketId,
      source_evidence_reference: input.sourceEvidenceReference,
      calculation_evidence_reference: input.calculationEvidenceReference,
      coverage_evidence_reference: input.coverageEvidenceReference,
      notes: input.notes ?? null,
    },
  });
}

export async function recordIpControlReviewExport(
  reviewId: string,
  // The API records the outcome; it does not produce the artifact. Only report
  // "generated" once a document has actually been produced.
  input: { outcome: "generated" | "failed"; errorRedacted?: string | null },
): Promise<IpControlReview> {
  return apiRequest(`/api/ip/control-reviews/${reviewId}/export`, {
    method: "POST",
    body: {
      outcome: input.outcome,
      error_redacted: input.errorRedacted ?? null,
    },
  });
}

export async function signOffIpControlReview(
  reviewId: string,
  // The attestation is the point of a sign-off, not paperwork around it: it is
  // what the signer is putting their name to.
  input: { expectedVersion: number; attestation: string },
): Promise<IpControlReview> {
  return apiRequest(`/api/ip/control-reviews/${reviewId}/sign-off`, {
    method: "POST",
    body: {
      expected_version: input.expectedVersion,
      attestation: input.attestation,
    },
  });
}

export type IpCoverageTransferAwaiting = {
  coverage_id: string;
  docket_id: string;
  docket_title: string;
  docket_identifier: string | null;
  deadline_title: string | null;
  due_on: string | null;
  days_until_due: number | null;
  critical: boolean;
  transfer_kind: "proposed" | "immediate";
  responsible_membership_id: string;
  responsible_label: string;
  escalation_membership_id: string | null;
  escalation_label: string | null;
  reason: string | null;
  reassignment_version: number;
};

export async function fetchIpCoverageTransfersAwaitingMe(): Promise<{
  transfers: IpCoverageTransferAwaiting[];
}> {
  return apiRequest("/api/ip/deadline-coverages/awaiting-me");
}

export async function decideIpCoverageTransfer(
  coverageId: string,
  input: { decision: "accepted" | "rejected"; reason?: string },
): Promise<unknown> {
  return apiRequest(`/api/ip/deadline-coverages/${coverageId}/replacement-decision`, {
    method: "POST",
    body: {
      decision: input.decision,
      ...(input.reason ? { reason: input.reason } : {}),
    },
  });
}

export async function bulkReassignIpCoverage(input: {
  fromMembershipId: string;
  toMembershipId: string;
  reason: string;
  expectedVersions: Record<string, number>;
  // Defaults to "proposed": responsibility moves only once the replacement
  // accepts. "immediate" is for departure and emergency and requires an
  // escalation owner.
  transferMode?: "proposed" | "immediate";
  escalationMembershipId?: string;
}): Promise<{
  reassigned_count: number;
  responsible_count: number;
  backup_count: number;
  coverage_ids: string[];
  transfer_mode: "proposed" | "immediate";
  pending_count: number;
}> {
  return apiRequest("/api/ip/deadline-coverages/bulk-reassign", {
    method: "POST",
    body: {
      from_membership_id: input.fromMembershipId,
      to_membership_id: input.toMembershipId,
      reason: input.reason,
      expected_versions: input.expectedVersions,
      ...(input.transferMode ? { transfer_mode: input.transferMode } : {}),
      ...(input.escalationMembershipId
        ? { escalation_membership_id: input.escalationMembershipId }
        : {}),
    },
  });
}

export async function addIpRelatedRightObligation(
  docketId: string,
  input: {
    title: string;
    obligationType: "renewal" | "royalty" | "recordal" | "consent" | "quality_control" | "termination" | "other";
    ownerMembershipId: string;
    dueOn?: string | null;
    evidenceReference: string;
  },
): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/related-right-obligations`,
    {
      method: "POST",
      body: {
        title: input.title,
        obligation_type: input.obligationType,
        owner_membership_id: input.ownerMembershipId,
        due_on: input.dueOn ?? null,
        evidence_reference: input.evidenceReference,
      },
    },
  );
}

export async function completeIpRelatedRightObligation(input: {
  docketId: string;
  obligationId: string;
  completionEvidenceReference: string;
}): Promise<IpDocket> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/related-right-obligations/${encodeURIComponent(input.obligationId)}/complete`,
    {
      method: "POST",
      body: {
        expected_status: "open",
        completion_evidence_reference: input.completionEvidenceReference,
      },
    },
  );
}

export async function reconcileIpCosts(
  docketId: string,
): Promise<IpCostReconciliationReport> {
  return apiRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/cost-items/reconcile`,
    { method: "POST" },
  );
}
