import { apiDownloadRequest, apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import type { BulkImportDomain, BulkImportHistory, BulkImportManifest, IpDocket, IpDocketAuditFilters, IpDocketAuditList, IpDocketEvent, IpDocketListPage, IpDocketListParams, IpDocument, IpDocumentAliasImportResult, IpDocumentBulkItem, IpDocumentBulkPreview, IpDocumentListParams, IpDocumentListResponse, IpDocumentNamingPreview, IpDocumentRetirementPreview, IpDocumentState, IpDocumentTaxonomy, IpDocumentUploadResult, IpForeignAssociateCreateOptions, IpForeignAssociateInstruction, IpForeignAssociateReminder, IpForeignAssociateStatus, IpForeignAssociateTransactionKind, IpForeignAssociateWorkspace, IpIdentifier, IpImportJob, IpImportPreview, IpJournalCapturedEvidence, IpJournalFeedStatus, IpJournalIngestResult, IpJournalPublication, IpJournalPublicationScope, IpMatterLink, IpMatterLinkList, IpMatterRelationRole, IpOffsetPage, IpPortalClientInstruction, IpPortfolioDatesResponse, IpPortfolioDatesUpdate, IpPortfolioExportJob, IpPortfolioExportPreview, IpPortfolioFamilyResponse, IpPortfolioFilters, IpPortfolioResponse, IpPortfolioSavedView, IpRecordal, IpRecordalInstrumentOptions, IpRecordalListItem, IpRecordalParty, IpRecordalStatus, IpRecordalTransactionKind, IpRecordalType, IpRecordalWorkspace, IpRegistryDiff, IpRegistryDiffPage, IpRegistryLink, IpRegistrySnapshotResult, IpRegistryWorkspacePage, IpRenewalInstruction, IpRenewalPortfolio, IpRenewalState, IpRenewalTerm, IpRenewalTrackerCategory, IpRenewalTrackerResponse, IpRenewalTransitionReferences, IpTitleInterest, IpTrackedCaseReference, IpWatchDisposition, IpWatchHandoff, IpWatchHit, IpWatchProfile, IpWatchWorkspace, IpWatchWorkspacePageParams, IpWorkspaceConfiguration, IpWorkspaceConfigurationStatus, IpWorkspaceReadiness, IpWorkspaceTestResult, MadridActionKind, MadridRecord, MadridWorkspace } from "./endpoints-ip-types";

export async function fetchIpDocuments(
  options: IpDocumentListParams = {},
): Promise<IpDocumentListResponse> {
  const params = new URLSearchParams();
  if (options.includeHistory) params.set("include_history", "true");
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.include_total !== undefined) params.set("include_total", String(options.include_total));
  const query = params.toString();
  return apiGetRequest(query ? `/api/ip/documents?${query}` : "/api/ip/documents", options);
}

export async function fetchIpDocument(documentId: string, options?: EndpointRequestOptions): Promise<IpDocument> {
  return apiGetRequest(`/api/ip/documents/${encodeURIComponent(documentId)}`, options);
}

/**
 * The docket's current documents: linked to the docket or to one of its events
 * or deadlines (what the recordal, Madrid and foreign-associate validators
 * accept). Retired documents appear only with includeHistory.
 */
export async function fetchIpDocumentsForDocket(
  docketId: string,
  options: IpDocumentListParams = {},
): Promise<IpDocumentListResponse> {
  const params = new URLSearchParams({ docket_id: docketId });
  if (options.includeHistory) params.set("include_history", "true");
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.include_total !== undefined) params.set("include_total", String(options.include_total));
  return apiGetRequest(`/api/ip/documents?${params.toString()}`, options);
}

export async function fetchIpDocumentRetirement(documentId: string, options?: EndpointRequestOptions): Promise<IpDocumentRetirementPreview> {
  return apiGetRequest(`/api/ip/documents/${encodeURIComponent(documentId)}/retirement`, options);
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

export async function fetchIpDocumentTaxonomy(options?: EndpointRequestOptions): Promise<IpDocumentTaxonomy> {
  return apiGetRequest("/api/ip/document-taxonomy", options);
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

export async function fetchIpWorkspaceReadiness(options?: EndpointRequestOptions): Promise<IpWorkspaceReadiness> {
  const data = await apiGetRequest<IpWorkspaceReadiness>("/api/ip/readiness", options);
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
  input?: { limit?: number; cursor?: string | null; include_total?: boolean },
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
  if (input?.include_total !== undefined) params.set("include_total", String(input.include_total));
  return params;
}

export async function fetchIpPortfolio(
  filters: IpPortfolioFilters,
  input?: { limit?: number; cursor?: string | null; include_total?: boolean },
  options?: EndpointRequestOptions,
): Promise<IpPortfolioResponse> {
  const params = ipPortfolioParams(filters, input);
  return apiGetRequest(`/api/ip/portfolio?${params.toString()}`, options);
}

export async function fetchIpDocketAudit(
  docketId: string,
  filters?: IpDocketAuditFilters,
  options?: EndpointRequestOptions,
): Promise<IpDocketAuditList> {
  const params = new URLSearchParams();
  if (filters?.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters?.offset !== undefined) params.set("offset", String(filters.offset));
  if (filters?.cursor) params.set("cursor", filters.cursor);
  if (filters?.include_total !== undefined) {
    params.set("include_total", String(filters.include_total));
  }
  const query = params.toString();
  return apiGetRequest<IpDocketAuditList>(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/audit${query ? `?${query}` : ""}`,
    options,
  );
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
  options?: EndpointRequestOptions,
): Promise<IpPortfolioFamilyResponse> {
  const params = ipPortfolioParams(filters, input);
  params.set("grouping", input.grouping);
  return apiGetRequest(`/api/ip/portfolio/families?${params.toString()}`, options);
}

export async function listIpPortfolioSavedViews(options?: EndpointRequestOptions): Promise<{
  views: IpPortfolioSavedView[];
}> {
  return apiGetRequest("/api/ip/portfolio/views", options);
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

export async function listIpPortfolioExports(options?: EndpointRequestOptions): Promise<{
  jobs: IpPortfolioExportJob[];
}> {
  return apiGetRequest("/api/ip/portfolio/exports", options);
}

export async function getIpPortfolioExport(id: string, options?: EndpointRequestOptions): Promise<IpPortfolioExportJob> {
  return apiGetRequest(`/api/ip/portfolio/exports/${encodeURIComponent(id)}`, options);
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

export async function listIpPortfolioImports(options?: EndpointRequestOptions): Promise<{ jobs: IpImportJob[] }> {
  return apiGetRequest("/api/ip/imports/history", options);
}

export async function getIpPortfolioImport(
  id: string,
  options?: EndpointRequestOptions & { readonly client?: unknown },
): Promise<IpImportPreview> {
  return apiGetRequest(`/api/ip/imports/${encodeURIComponent(id)}`, options);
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

export async function downloadIpPortfolioImportTemplate(format: "xlsx" | "csv"): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `/api/ip/imports/template?format=${encodeURIComponent(format)}`,
  );
  return blob;
}

export async function listBulkImportJobs(
  domain?: BulkImportDomain,
  limit = 50,
  options?: EndpointRequestOptions,
): Promise<BulkImportHistory> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (domain) params.set("domain", domain);
  return apiGetRequest(`/api/imports/history?${params.toString()}`, options);
}

export async function getBulkImportManifest(
  domain: BulkImportDomain,
  jobId: string,
  options?: EndpointRequestOptions,
): Promise<BulkImportManifest> {
  return apiGetRequest(
    `/api/imports/${encodeURIComponent(domain)}/${encodeURIComponent(jobId)}/manifest`, options,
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

/**
 * One page of visible trademark dockets, most recently updated first.
 * With no argument (including as a bare React Query `queryFn`) this is the
 * original first page of 100 active dockets; pass `query`, `cursor`,
 * `include_inactive`, or `docket_status` to search, page, or view archived records.
 */
export async function fetchIpDockets(
  params: IpDocketListParams & {
    include_inactive?: boolean;
    docket_status?: readonly string[];
  } = {},
): Promise<IpDocketListPage> {
  const search = new URLSearchParams();
  const query = typeof params.query === "string" ? params.query.trim() : "";
  if (query) search.set("query", query);
  if (typeof params.cursor === "string" && params.cursor) search.set("cursor", params.cursor);
  if (typeof params.limit === "number") search.set("limit", String(params.limit));
  for (const recordType of params.recordTypes ?? []) search.append("record_type", recordType);
  if (params.include_inactive) search.set("include_inactive", "true");
  for (const status of params.docket_status ?? []) {
    const trimmed = status.trim();
    if (trimmed) search.append("docket_status", trimmed);
  }
  const suffix = search.toString();
  return apiRequest(`/api/ip/dockets${suffix ? `?${suffix}` : ""}`, { signal: params.signal });
}

export async function fetchIpDocket(
  docketId: string,
  options?: EndpointRequestOptions & { includeInactive?: boolean },
): Promise<IpDocket> {
  const suffix = options?.includeInactive ? "?include_inactive=true" : "";
  return apiGetRequest(`/api/ip/dockets/${encodeURIComponent(docketId)}${suffix}`, options);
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
  options?: EndpointRequestOptions,
): Promise<IpForeignAssociateWorkspace> {
  return apiGetRequest(
    `/api/ip/foreign-associate-instructions/${encodeURIComponent(instructionId)}/workspace`, options,
  );
}

export async function fetchIpPortalClientInstructions(options?: EndpointRequestOptions): Promise<{
  instructions: IpPortalClientInstruction[];
}> {
  return apiGetRequest("/api/ip/portal/client-instructions", options);
}

export async function fetchIpForeignAssociateCreateOptions(input: {
  docketId: string;
  targetJurisdiction?: string | null;
}, options?: EndpointRequestOptions): Promise<IpForeignAssociateCreateOptions> {
  const query = new URLSearchParams({ docket_id: input.docketId });
  if (input.targetJurisdiction) query.set("target_jurisdiction", input.targetJurisdiction);
  return apiGetRequest(`/api/ip/foreign-associate-instructions/create-options?${query.toString()}`, options);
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
  options?: EndpointRequestOptions,
): Promise<IpRecordalWorkspace> {
  return apiGetRequest(`/api/ip/recordals/${encodeURIComponent(recordalId)}/workspace`, options);
}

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

export async function fetchMadridWorkspace(recordId: string, options?: EndpointRequestOptions): Promise<MadridWorkspace> {
  return apiGetRequest(
    `/api/ip/international-registrations/${encodeURIComponent(recordId)}/workspace`, options,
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
  page: IpWatchWorkspacePageParams = {},
  options?: EndpointRequestOptions,
): Promise<IpWatchWorkspace> {
  const hasCursor = Boolean(
    page.profiles_cursor || page.hits_cursor || page.publications_cursor,
  );
  const params = new URLSearchParams({
    limit: String(page.limit ?? IP_WATCH_PAGE_SIZE),
  });
  if (page.offset !== undefined) {
    params.set("offset", String(page.offset));
  } else if (!hasCursor) {
    params.set("offset", "0");
  }
  if (page.profiles_cursor) params.set("profiles_cursor", page.profiles_cursor);
  if (page.hits_cursor) params.set("hits_cursor", page.hits_cursor);
  if (page.publications_cursor) params.set("publications_cursor", page.publications_cursor);
  if (page.include_total !== undefined) {
    params.set("include_total", String(page.include_total));
  }
  if (docketId) params.set("docket_id", docketId);
  return apiGetRequest(`/api/ip/watch?${params.toString()}`, options);
}

export async function fetchIpJournalFeedStatus(options?: EndpointRequestOptions): Promise<IpJournalFeedStatus> {
  return apiGetRequest("/api/ip/watch/journal-feed", options);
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
  options?: EndpointRequestOptions,
): Promise<{ publications: IpJournalPublication[] }> {
  const params = new URLSearchParams({ limit: "25" });
  if (query.trim()) params.set("q", query.trim());
  return apiGetRequest(`/api/ip/watch/publications?${params.toString()}`, options);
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
  options?: EndpointRequestOptions,
): Promise<IpRegistryWorkspacePage> {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (docketId) query.set("docket_id", docketId);
  return apiGetRequest(`/api/ip/registry-links?${query}`, options);
}

export async function fetchIpRegistryDiffs(
  linkId: string,
  limit = 50,
  offset = 0,
  options?: EndpointRequestOptions,
): Promise<IpRegistryDiffPage> {
  const query = new URLSearchParams({
    resolution: "unresolved",
    limit: String(limit),
    offset: String(offset),
  });
  return apiGetRequest(
    `/api/ip/registry-links/${encodeURIComponent(linkId)}/diffs?${query}`, options,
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
  options?: EndpointRequestOptions,
): Promise<IpTrackedCaseReference[]> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/tracked-case-references`, options,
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
  options?: EndpointRequestOptions,
): Promise<IpMatterLinkList> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(docketId)}/matter-links`, options,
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

export async function fetchIpRenewalPortfolio(options?: EndpointRequestOptions): Promise<IpRenewalPortfolio> {
  return apiGetRequest("/api/ip/renewals/portfolio", options);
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

export async function fetchIpRenewalTransitionReferences(input: {
  docketId: string;
  termId: string;
}, options?: EndpointRequestOptions): Promise<IpRenewalTransitionReferences> {
  return apiGetRequest(
    `/api/ip/dockets/${encodeURIComponent(input.docketId)}/renewal-terms/${encodeURIComponent(input.termId)}/transition-references`, options,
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
