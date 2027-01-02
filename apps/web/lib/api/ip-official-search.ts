import { apiRequest } from "./client";

export type IpOfficialSearchReviewItem = { field: string; reason: string };

export type IpOfficialSearchMatch = {
  docket_id: string;
  docket_title: string;
  application_id: string;
  application_number: string;
};

export type IpOfficialSearchImport = {
  id: string;
  source_kind: "ipindia_estatus" | "ipindia_eregister" | "ipindia_public_search";
  official_url: string;
  search_query: Record<string, unknown>;
  original_filename: string;
  content_kind: "html" | "pdf";
  byte_size: number;
  file_sha256: string;
  parser_version: string;
  parse_status: "parsed" | "needs_review" | "unreadable";
  fields: Record<string, unknown>;
  published_values: Record<string, string>;
  review_items: IpOfficialSearchReviewItem[];
  attribution: string;
  resolution_status: "pending" | "linked" | "staged_new_record" | "dismissed";
  resolution_reason: string | null;
  linked_docket_id: string | null;
  linked_application_id: string | null;
  registry_snapshot_id: string | null;
  import_job_id: string | null;
  uploaded_by_membership_id: string;
  uploaded_by_label: string | null;
  uploaded_at: string;
  resolved_at: string | null;
  version: number;
  matches: IpOfficialSearchMatch[];
};

export type IpOfficialSearchImportPage = {
  records: IpOfficialSearchImport[];
  total: number;
  limit: number;
  offset: number;
};

const BASE = "/api/ip/official-search/imports";

/** One page of imports, newest first; older pages are read on request. */
export async function listIpOfficialSearchImports(
  options: { offset?: number; signal?: AbortSignal } = {},
): Promise<IpOfficialSearchImportPage> {
  const offset = options.offset ?? 0;
  return apiRequest(`${BASE}?limit=25&offset=${offset}`, { signal: options.signal });
}

export async function uploadIpOfficialSearchPage(input: {
  metadata: Record<string, unknown>;
  file: File;
}): Promise<{ record: IpOfficialSearchImport; duplicate_upload: boolean }> {
  const body = new FormData();
  body.append("metadata_json", JSON.stringify(input.metadata));
  body.append("upload", input.file);
  return apiRequest(BASE, { method: "POST", body });
}

export async function linkIpOfficialSearchImport(input: {
  importId: string;
  expectedVersion: number;
  applicationId: string;
}): Promise<{ record: IpOfficialSearchImport; registry_link_id: string; diff_count: number; no_change: boolean }> {
  return apiRequest(`${BASE}/${encodeURIComponent(input.importId)}/link`, {
    method: "POST",
    body: { expected_version: input.expectedVersion, application_id: input.applicationId },
  });
}

export async function stageIpOfficialSearchImport(input: {
  importId: string;
  expectedVersion: number;
}): Promise<IpOfficialSearchImport> {
  return apiRequest(`${BASE}/${encodeURIComponent(input.importId)}/stage-new-record`, {
    method: "POST",
    body: { expected_version: input.expectedVersion },
  });
}

export async function dismissIpOfficialSearchImport(input: {
  importId: string;
  expectedVersion: number;
  reason: string;
}): Promise<IpOfficialSearchImport> {
  return apiRequest(`${BASE}/${encodeURIComponent(input.importId)}/dismiss`, {
    method: "POST",
    body: { expected_version: input.expectedVersion, reason: input.reason },
  });
}

export type IpLiveAssetType =
  | "trademark"
  | "patent"
  | "design"
  | "copyright"
  | "geographical_indication";

export type IpLiveRegistryProviderRecord = {
  provider_key: string;
  display_name: string;
  asset_scope: string[];
  automation_mode: string;
  requires_captcha: boolean;
  configured: boolean;
  enabled: boolean;
  cost_note: string;
  coverage_summary: string;
  reason: string | null;
};

export type IpLiveRegistryProvidersResponse = {
  journal_watch_schedule_ist: string;
  tm_journal_documents: number;
  tm_journal_entries: number;
  patent_design_journal_documents: number;
  patent_design_journal_notices: number;
  well_known_tm_count?: number;
  registered_gi_count?: number;
  gi_journal_documents?: number;
  gi_journal_notices?: number;
  providers: IpLiveRegistryProviderRecord[];
};

export type IpLiveRegistryHitRecord = {
  source_kind: string;
  source_label: string;
  asset_type: string;
  application_number: string | null;
  title: string;
  applicant_or_proprietor: string | null;
  status: string | null;
  filing_date: string | null;
  publication_date: string | null;
  classes_or_ipc: string[];
  journal_number: string | null;
  legal_status_events: string[];
  family_members: string[];
  source_url: string | null;
  from_cache: boolean;
  raw_fields: Record<string, unknown>;
};

export type IpRegistryRoutingMode = "direct_first" | "all_sources";

export type IpJurisdictionCode =
  | "IN"
  | "ALL"
  | "WO"
  | "EP"
  | "EU"
  | "US"
  | "GB"
  | "UK"
  | "CN"
  | "JP"
  | "KR"
  | "AU"
  | "SG"
  | "DE";

export type IpLiveRegistrySearchResponse = {
  asset_type: IpLiveAssetType;
  jurisdiction?: IpJurisdictionCode;
  routing_mode?: IpRegistryRoutingMode;
  live_refresh?: boolean;
  live_refresh_pending?: boolean;
  retry_after_seconds?: number | null;
  vendor_fallback_used?: boolean;
  sources_consulted: string[];
  sources_skipped: Record<string, string>;
  provider_calls_by_source?: Record<string, number>;
  indiacos_provider_calls: number;
  indiacos_from_cache: boolean;
  epo_ops_provider_calls: number;
  epo_ops_from_cache: boolean;
  total_results: number;
  results: IpLiveRegistryHitRecord[];
  checked_at: string;
};

export async function fetchAllIndiaIpRegistryProviders(): Promise<IpLiveRegistryProvidersResponse> {
  return apiRequest("/api/ip/registry/providers");
}

export async function liveSearchAllIndiaIpRegistry(payload: {
  asset_type: IpLiveAssetType;
  query?: string | null;
  application_number?: string | null;
  class_number?: number | null;
  jurisdiction?: IpJurisdictionCode;
  routing_mode?: IpRegistryRoutingMode;
  live_refresh?: boolean;
  include_litigation?: boolean;
  include_live_utilities?: boolean;
  include_journal_archive?: boolean;
  include_indiacos?: boolean;
  include_epo_ops?: boolean;
  include_global_providers?: boolean;
  limit?: number;
}): Promise<IpLiveRegistrySearchResponse> {
  return apiRequest("/api/ip/registry/live-search", {
    method: "POST",
    body: payload,
  });
}

export type IpOfficialFeedSyncItemRecord = {
  source_key: string;
  status: string;
  records_stored: number;
  unchanged: boolean;
  document_url: string | null;
  content_sha256: string | null;
  reason: string | null;
  external_requests: number;
};

export type IpOfficialFeedsSyncResponse = {
  results: IpOfficialFeedSyncItemRecord[];
  synced_at: string;
};

export async function syncOfficialIpIndiaFeeds(payload: {
  include_well_known_tm?: boolean;
  include_gi_register?: boolean;
  include_gi_journal?: boolean;
  force?: boolean;
}): Promise<IpOfficialFeedsSyncResponse> {
  return apiRequest("/api/ip/registry/sync-official-feeds", {
    method: "POST",
    body: payload,
  });
}


