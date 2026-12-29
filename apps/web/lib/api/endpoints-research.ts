import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { caseTrackingSupportMatrixTenantResponse, type CaseTrackingSupportMatrixTenantResponse } from "./schemas-admin";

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
}, options?: EndpointRequestOptions): Promise<{ courts: CourtRecord[] }> {
  const qs = new URLSearchParams();
  if (params?.forumLevel) qs.set("forum_level", params.forumLevel);
  const path = qs.toString() ? `/api/courts/?${qs.toString()}` : "/api/courts/";
  return apiGetRequest(path, options);
}

export async function fetchCourtProfile(courtId: string, options?: EndpointRequestOptions): Promise<CourtProfile> {
  return apiGetRequest(`/api/courts/${courtId}`, options);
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
  has_ocr_encoding_artifacts?: boolean;
  text_quality_warning?: string | null;
  ingested_at: string;
  retrieved_at: string | null;
};

export async function fetchAuthorityDocumentView(
  authorityId: string,
  options?: EndpointRequestOptions,
): Promise<AuthorityDocumentView> {
  return apiGetRequest(`/api/authorities/documents/${encodeURIComponent(authorityId)}`, options);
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

export async function fetchJudgeProfile(judgeId: string, options?: EndpointRequestOptions): Promise<JudgeProfile> {
  return apiGetRequest(`/api/courts/judges/${judgeId}`, options);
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
  options?: EndpointRequestOptions,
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
  return apiGetRequest(`/api/courts/judges/${judgeId}/authorities${suffix}`, options);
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

export async function listStatutes(options?: EndpointRequestOptions): Promise<StatuteListResponse> {
  return apiGetRequest("/api/statutes/", options);
}

export async function fetchStatute(statuteId: string, options?: EndpointRequestOptions): Promise<StatuteRecord> {
  return apiGetRequest(`/api/statutes/${statuteId}`, options);
}

export async function listStatuteSections(
  statuteId: string,
  options?: EndpointRequestOptions,
): Promise<StatuteSectionsListResponse> {
  return apiGetRequest(`/api/statutes/${statuteId}/sections`, options);
}

export async function fetchStatuteSection(
  statuteId: string,
  sectionNumber: string,
  options?: EndpointRequestOptions,
): Promise<StatuteSectionDetailResponse> {
  return apiGetRequest(
    `/api/statutes/${statuteId}/sections/${encodeURIComponent(sectionNumber)}`, options,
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
  options?: EndpointRequestOptions,
): Promise<{ versions: StatuteSourceVersionRecord[] }> {
  return apiGetRequest(
    `/api/statutes/verification/sections/${encodeURIComponent(sectionId)}/source-versions`, options,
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

export async function listLegalUpdateWatchlists(options?: EndpointRequestOptions): Promise<LegalUpdateWatchlistListResponse> {
  return apiGetRequest("/api/statutes/legal-updates/watchlists", options);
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
}, options?: EndpointRequestOptions): Promise<LegalUpdateListResponse> {
  const qs = new URLSearchParams();
  if (input?.includeDismissed) qs.set("include_dismissed", "true");
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiGetRequest(
    `/api/statutes/legal-updates${qs.toString() ? `?${qs.toString()}` : ""}`, options,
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
  options?: EndpointRequestOptions,
): Promise<LegalUpdateDigestPreviewResponse> {
  return apiGetRequest(`/api/statutes/legal-updates/digest-preview?limit=${limit}`, options);
}

export async function listLegalUpdateSourceRecords(input?: {
  sourceKey?: string;
  updateType?: LegalUpdateType;
  statuteId?: string;
  summaryStatus?: LegalUpdateSourceRecord["summary_status"];
  sinceDate?: string;
  untilDate?: string;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<LegalUpdateSourceRecordListResponse> {
  const qs = new URLSearchParams();
  if (input?.sourceKey) qs.set("source_key", input.sourceKey);
  if (input?.updateType) qs.set("update_type", input.updateType);
  if (input?.statuteId) qs.set("statute_id", input.statuteId);
  if (input?.summaryStatus) qs.set("summary_status", input.summaryStatus);
  if (input?.sinceDate) qs.set("since_date", input.sinceDate);
  if (input?.untilDate) qs.set("until_date", input.untilDate);
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiGetRequest(
    `/api/statutes/legal-updates/source-records${qs.toString() ? `?${qs.toString()}` : ""}`, options,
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
  options?: EndpointRequestOptions,
): Promise<StatuteAmendmentHistoryResponse> {
  return apiGetRequest(
    `/api/statutes/${encodeURIComponent(statuteId)}/amendment-history`, options,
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
  filing_number?: string | null;
  year?: number | null;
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
  can_search_with_available_details?: boolean;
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

export async function fetchCaseTrackingStatus(options?: EndpointRequestOptions): Promise<CaseTrackingProviderStatus> {
  return apiGetRequest("/api/case-tracking/status", options);
}

export async function fetchCaseTrackingSupportMatrix(options?: EndpointRequestOptions): Promise<CaseTrackingSupportMatrixTenantResponse> {
  const data = await apiGetRequest<unknown>("/api/case-tracking/support-matrix", options);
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
}, options?: EndpointRequestOptions): Promise<CaseTrackingBookmarkListResponse> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.include_total) qs.set("include_total", "true");
  const query = qs.toString();
  return apiGetRequest(query ? `/api/case-tracking/bookmarks?${query}` : "/api/case-tracking/bookmarks", options);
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
  options?: EndpointRequestOptions,
): Promise<CaseTrackingUpdateListResponse> {
  return apiGetRequest(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/updates`, options,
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

export async function listJudgeAliases(options?: EndpointRequestOptions): Promise<JudgeAliasListResponse> {
  return apiGetRequest("/api/courts/judges/aliases", options);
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
  options?: EndpointRequestOptions,
): Promise<{
  reviews: JudgeMappingReview[];
  returned_count: number;
  limit: number;
  has_more: boolean;
}> {
  const query = new URLSearchParams({ status, limit: String(limit) });
  return apiGetRequest(`/api/judge-mapping/reviews?${query.toString()}`, options);
}

export async function listCuratorJudges(params: {
  courtId?: string;
  q?: string;
  limit?: number;
} = {}, options?: EndpointRequestOptions): Promise<{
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
  return apiGetRequest(`/api/judge-mapping/catalog/judges?${query.toString()}`, options);
}

export async function listCuratorBenches(params: {
  courtId?: string;
  q?: string;
  limit?: number;
} = {}, options?: EndpointRequestOptions): Promise<{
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
  return apiGetRequest(`/api/judge-mapping/catalog/benches?${query.toString()}`, options);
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

export type AuthoritySearchPartyRole = "any" | "petitioner" | "respondent";

export type AuthoritySearchFacetBucket = {
  value: string;
  label: string;
  count: number;
};

export type AuthoritySearchFacets = {
  by_forum: AuthoritySearchFacetBucket[];
  by_court: AuthoritySearchFacetBucket[];
  by_year: AuthoritySearchFacetBucket[];
  by_document_type: AuthoritySearchFacetBucket[];
  by_outcome: AuthoritySearchFacetBucket[];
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
  outcome_label?: string | null;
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
  has_ocr_encoding_artifacts?: boolean;
  text_quality_warning?: string | null;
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

export async function searchAuthorities(
  input: {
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
    actSection?: string | null;
    decisionYearFrom?: number | null;
    decisionYearTo?: number | null;
    partyRole?: AuthoritySearchPartyRole | null;
    outcomeLabel?: string | null;
  },
  options?: EndpointRequestOptions,
): Promise<{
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
  facets?: AuthoritySearchFacets | null;
}> {
  const controller = new AbortController();
  const externalSignal = options?.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timeout = window.setTimeout(() => controller.abort(), 35_000);
  const trimmedActSection = input.actSection?.trim();
  const trimmedOutcome = input.outcomeLabel?.trim();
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
        ...(trimmedActSection ? { act_section: trimmedActSection } : {}),
        ...(input.decisionYearFrom != null
          ? { decision_year_from: input.decisionYearFrom }
          : {}),
        ...(input.decisionYearTo != null
          ? { decision_year_to: input.decisionYearTo }
          : {}),
        ...(input.partyRole && input.partyRole !== "any"
          ? { party_role: input.partyRole }
          : {}),
        ...(trimmedOutcome ? { outcome_label: trimmedOutcome } : {}),
        // Sent only when asked for: an ordinary search carries the same
        // body it always has, and the server leaves short ones out.
        ...(input.includeShort ? { include_short: true } : {}),
      },
    });
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", onExternalAbort);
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

export async function fetchIndianKanoonReadiness(options?: EndpointRequestOptions): Promise<IndianKanoonReadiness> {
  return apiGetRequest("/api/authorities/providers/indian-kanoon/readiness", options);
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

export async function fetchAuthorityResearchReports(options?: EndpointRequestOptions): Promise<{
  reports: AuthorityResearchReport[];
}> {
  return apiGetRequest("/api/authorities/research-reports", options);
}

export type AuthorityCorpusStats = {
  document_count: number;
  chunk_count: number;
  embedded_chunk_count: number;
  forum_counts: Record<string, number>;
  last_ingested_at: string | null;
};

export async function fetchAuthorityCorpusStats(options?: EndpointRequestOptions): Promise<AuthorityCorpusStats> {
  return apiGetRequest<AuthorityCorpusStats>("/api/authorities/stats", options);
}

export type HighCourtCoverageRecord = {
  catalog_key: string;
  s3_code: string;
  court_name: string;
  document_count: number;
  chunk_count: number | null;
  embedded_chunk_count: number | null;
  layer2_structured_count: number | null;
  min_decision_date: string | null;
  max_decision_date: string | null;
  coverage_status: "missing" | "indexed" | "embedded";
};

export type CourtCoverageSummary = {
  court_name: string;
  document_count: number;
  min_decision_date: string | null;
  max_decision_date: string | null;
};

export type AuthorityCorpusCoverageResponse = {
  total_documents: number;
  total_chunks: number;
  embedded_chunks: number;
  high_court_catalog_count: number;
  covered_high_courts_count: number;
  missing_high_courts_count: number;
  missing_high_courts: string[];
  high_courts: HighCourtCoverageRecord[];
  other_courts: CourtCoverageSummary[];
  chunk_counts_exact: boolean;
};

export async function fetchAuthorityCorpusCoverage(
  options?: EndpointRequestOptions,
): Promise<AuthorityCorpusCoverageResponse> {
  return apiGetRequest<AuthorityCorpusCoverageResponse>("/api/authorities/coverage", options);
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

export async function listJudgmentAlertRules(options?: EndpointRequestOptions): Promise<{
  rules: JudgmentAlertRule[];
}> {
  return apiGetRequest("/api/authorities/alerts/rules", options);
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
}, options?: EndpointRequestOptions): Promise<{ alerts: JudgmentAlert[] }> {
  const params = new URLSearchParams();
  if (input?.includeDismissed) params.set("include_dismissed", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  const path = params.toString()
    ? `/api/authorities/alerts?${params.toString()}`
    : "/api/authorities/alerts";
  return apiGetRequest(path, options);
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
}, options?: EndpointRequestOptions): Promise<{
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
  return apiGetRequest(path, options);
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
}, options?: EndpointRequestOptions): Promise<{ annotations: SavedAuthorityAnnotation[] }> {
  const params = new URLSearchParams();
  if (input?.includeArchived) params.set("include_archived", "true");
  if (input?.limit) params.set("limit", String(input.limit));
  const qs = params.toString();
  return apiGetRequest<{ annotations: SavedAuthorityAnnotation[] }>(
    qs ? `/api/authorities/annotations?${qs}` : "/api/authorities/annotations", options,
  );
}
