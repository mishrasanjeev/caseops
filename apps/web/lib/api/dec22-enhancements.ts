/**
 * Typed frontend API clients for Dec 22, 2026 enhancements & MoM capabilities:
 * - IMP-001: Case Tracking Bulk Order & Judgment Import ("Download All Files")
 * - ENH-001: Shared Indian Court Registry & Related Matters Across India import
 * - ENH-002: Active Alerts Centre filters, actions, and party alias/mute rules
 * - ENH-003: Virtual Hearing / VC endpoint resolution & admin management
 * - ENH-004: Official Cause List sync, ingest, and manual overrides
 * - P2-002: Outside Counsel combined workspace + external directory search & import-and-assign
 * - P2-003: Matter Portfolio Report customisable ON/OFF columns, preview, and PDF/XLSX/CSV export
 */

import { apiRequest } from "@/lib/api/client";
import { downloadApiFileWithPost } from "@/lib/api/endpoints-shared";

// --- IMP-001: Bulk Order & Judgment Import ---

export interface BulkOrderImportPreviewItem {
  update_id: string;
  source_record_key: string;
  source_title: string;
  source_order_date: string | null;
  source_url: string | null;
  update_type: string;
  date_review_required: boolean;
  already_imported: boolean;
  existing_attachment_id: string | null;
  linked_court_order_id: string | null;
  linked_hearing_id: string | null;
  sequence_index: number | null;
}

export interface BulkOrderImportPreviewResponse {
  bookmark_id: string;
  tracked_case_id: string;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  can_upload_documents: boolean;
  permission_reason: string | null;
  available_count: number;
  already_imported_count: number;
  items: BulkOrderImportPreviewItem[];
}

export interface BulkOrderImportItemRecord {
  id: string;
  tracked_case_update_id: string | null;
  source_record_key: string;
  dedup_key: string;
  provider_name: string;
  source_order_id: string | null;
  source_url: string | null;
  source_title: string;
  source_order_date: string | null;
  date_review_required: boolean;
  status: string;
  attachment_id: string | null;
  linked_court_order_id: string | null;
  linked_hearing_id: string | null;
  sequence_index: number | null;
  file_sha256: string | null;
  provider_status_code: number | null;
  error_message: string | null;
  retrieved_at: string | null;
}

export interface BulkOrderImportJobRecord {
  id: string;
  bookmark_id: string | null;
  tracked_case_id: string;
  matter_id: string;
  matter_code: string | null;
  matter_title: string | null;
  status: string;
  total_files: number;
  processed_files: number;
  imported_files: number;
  duplicate_files: number;
  failed_files: number;
  review_required_files: number;
  error_summary: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  items: BulkOrderImportItemRecord[];
}

export function fetchBulkOrderImportPreview(bookmarkId: string) {
  return apiRequest<BulkOrderImportPreviewResponse>(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/preview`,
  );
}

export function startBulkOrderImport(bookmarkId: string, updateIds?: string[]) {
  return apiRequest<BulkOrderImportJobRecord>(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import`,
    {
      method: "POST",
      body: updateIds ? { update_ids: updateIds } : {},
    },
  );
}

export function fetchBulkOrderImportJob(bookmarkId: string, jobId: string) {
  return apiRequest<BulkOrderImportJobRecord>(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/${encodeURIComponent(jobId)}`,
  );
}

export function retryFailedBulkOrderImport(bookmarkId: string, jobId: string) {
  return apiRequest<BulkOrderImportJobRecord>(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/${encodeURIComponent(jobId)}/retry-failed`,
    { method: "POST" },
  );
}

// --- ENH-001: Court Registry & Related Matters External Import ---

export interface CourtRegistryEntryRecord {
  court_id: string;
  forum_hierarchy: string;
  state: string;
  court_name: string;
  benches: string[];
  case_types: string[];
  connector_name: string;
  automation_mode: string;
  requires_captcha: boolean;
  official_portal_url: string;
  vc_portal_url: string | null;
  cause_list_portal_url: string | null;
  capabilities: Record<string, boolean>;
}

export interface CourtRegistryResponse {
  hierarchies: Array<{ value: string; label: string }>;
  states: string[];
  courts: CourtRegistryEntryRecord[];
  partner_api_configured: boolean;
  refresh_cycle_minutes: number;
  checked_at: string;
}

export function fetchCourtRegistry(params?: {
  forum_hierarchy?: string;
  state?: string;
  q?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.forum_hierarchy) sp.set("forum_hierarchy", params.forum_hierarchy);
  if (params?.state) sp.set("state", params.state);
  if (params?.q) sp.set("q", params.q);
  const qs = sp.toString();
  return apiRequest<CourtRegistryResponse>(`/api/matters/court-registry${qs ? `?${qs}` : ""}`);
}

export interface AddExternalCaseToWorkspaceRequest {
  title: string;
  court_name: string;
  forum_level?: string | null;
  bench_name?: string | null;
  case_type?: string | null;
  case_number?: string | null;
  case_year?: number | null;
  filing_number?: string | null;
  cnr_number?: string | null;
  petitioner?: string | null;
  respondent?: string | null;
  judge_name?: string | null;
  courtroom?: string | null;
  status?: string | null;
  filing_date?: string | null;
  next_hearing_on?: string | null;
  practice_area?: string | null;
  source_name?: string;
  source_url?: string | null;
  refresh_existing?: boolean;
}

export interface AddExternalCaseToWorkspaceResponse {
  outcome: "imported" | "already_exists" | "refreshed";
  matter_id: string;
  matter_code: string;
  matter_title: string;
  tracked_case_id: string | null;
  bookmark_id: string | null;
  practice_area: string;
  practice_area_is_caseops_classification: boolean;
  message: string;
}

export function importExternalCaseToWorkspace(payload: AddExternalCaseToWorkspaceRequest) {
  return apiRequest<AddExternalCaseToWorkspaceResponse>("/api/matters/related-search/import", {
    method: "POST",
    body: payload,
  });
}

// --- ENH-002: Active Alerts Centre Actions & Party Rules ---

export interface WorkspaceAlertActionResponse {
  alert_key: string;
  action: string;
  is_read: boolean;
  acknowledged_at: string | null;
  dismissed_at: string | null;
  muted_rule_id: string | null;
  unread_count?: number;
}

export function performWorkspaceAlertAction(
  alertKey: string,
  payload: {
    action: "mark_read" | "mark_unread" | "acknowledge" | "dismiss" | "restore" | "mute_party";
    matter_id?: string | null;
    event_type?: string | null;
    title?: string | null;
    matched_party?: string | null;
    case_number?: string | null;
    cnr_number?: string | null;
    court_name?: string | null;
  },
) {
  return apiRequest<WorkspaceAlertActionResponse>(
    `/api/matters/active-alerts/${encodeURIComponent(alertKey)}/action`,
    { method: "POST", body: payload },
  );
}

export interface WorkspaceAlertPartyRuleRecord {
  id: string;
  matter_id: string | null;
  rule_kind: "alias" | "muted";
  canonical_party: string;
  alias_name: string;
  created_at: string;
}

export function fetchWorkspaceAlertPartyRules() {
  return apiRequest<{ rules: WorkspaceAlertPartyRuleRecord[] }>(
    "/api/matters/active-alerts/party-rules",
  );
}

export function createWorkspaceAlertPartyRule(payload: {
  matter_id?: string | null;
  rule_kind: "alias" | "muted";
  canonical_party: string;
  alias_name: string;
}) {
  return apiRequest<WorkspaceAlertPartyRuleRecord>("/api/matters/active-alerts/party-rules", {
    method: "POST",
    body: payload,
  });
}

export function deleteWorkspaceAlertPartyRule(ruleId: string) {
  return apiRequest<void>(
    `/api/matters/active-alerts/party-rules/${encodeURIComponent(ruleId)}`,
    { method: "DELETE" },
  );
}

// --- ENH-003: Virtual Hearing / VC Endpoint Resolution & Admin Registry ---

export interface CourtVcEndpointRecord {
  id: string | null;
  court_name: string;
  bench_name: string | null;
  courtroom_number: string | null;
  platform_name: string;
  meeting_url: string | null;
  meeting_id: string | null;
  access_instructions: string | null;
  is_portal_only: boolean;
  action_label: string;
  source_name: string;
  source_url: string | null;
  source_published_on: string | null;
  last_verified_at: string | null;
  verification_status: string;
  needs_verification_warning: boolean;
  warning_message: string | null;
  effective_from: string | null;
  effective_to: string | null;
  is_active: boolean;
  superseded_by_id: string | null;
  resolution_source: string | null;
}

export function resolveCourtVcLink(params: {
  court_name?: string | null;
  bench_name?: string | null;
  courtroom_number?: string | null;
  hearing_date?: string | null;
  hearing_meeting_url?: string | null;
}) {
  const sp = new URLSearchParams();
  if (params.court_name) sp.set("court_name", params.court_name);
  if (params.bench_name) sp.set("bench_name", params.bench_name);
  if (params.courtroom_number) sp.set("courtroom_number", params.courtroom_number);
  if (params.hearing_date) sp.set("hearing_date", params.hearing_date);
  if (params.hearing_meeting_url) sp.set("hearing_meeting_url", params.hearing_meeting_url);
  return apiRequest<CourtVcEndpointRecord>(`/api/matters/vc-links/resolve?${sp.toString()}`);
}

export function saveCourtVcEndpoint(payload: {
  court_name: string;
  bench_name?: string | null;
  courtroom_number?: string | null;
  meeting_url: string;
  meeting_id?: string | null;
  access_instructions?: string | null;
  is_portal_only?: boolean;
  source_name?: string;
  source_url?: string | null;
  source_published_on?: string | null;
  verified?: boolean;
}) {
  return apiRequest<CourtVcEndpointRecord>("/api/matters/vc-links", {
    method: "POST",
    body: payload,
  });
}

// --- ENH-004: Official Cause List Sync & Ingest ---

export interface OfficialCauseListEntryRecord {
  id: string;
  snapshot_id: string;
  matter_id: string | null;
  hearing_id: string | null;
  listing_date: string;
  cnr_number: string | null;
  case_type: string | null;
  case_number: string | null;
  case_year: number | null;
  case_title: string | null;
  item_number: string | null;
  court_number: string | null;
  judge_name: string | null;
  match_status: string;
  match_reason: string | null;
  manual_override_fields: string[];
  original_values: Record<string, string | null>;
  updated_at: string;
}

export interface OfficialCauseListSnapshotRecord {
  id: string;
  court_name: string;
  bench_name: string | null;
  listing_date: string;
  list_type: string;
  version_number: number;
  is_latest: boolean;
  source_name: string;
  source_url: string | null;
  source_title: string | null;
  published_at: string | null;
  retrieved_at: string;
  connector_status: string;
  status_detail: string | null;
  matched_count: number;
  needs_review_count: number;
  no_match_count: number;
  entries: OfficialCauseListEntryRecord[];
}

export function fetchOfficialCauseLists(params?: {
  date_from?: string;
  date_to?: string;
  court_name?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.date_from) sp.set("date_from", params.date_from);
  if (params?.date_to) sp.set("date_to", params.date_to);
  if (params?.court_name) sp.set("court_name", params.court_name);
  const qs = sp.toString();
  return apiRequest<{ snapshots: OfficialCauseListSnapshotRecord[] }>(
    `/api/cause-lists/official${qs ? `?${qs}` : ""}`,
  );
}

export function syncOfficialCauseList(payload: {
  court_name: string;
  bench_name?: string | null;
  listing_date: string;
  list_type: "daily" | "supplementary" | "advance" | "urgent" | "revised" | "civil" | "criminal";
}) {
  return apiRequest<OfficialCauseListSnapshotRecord>("/api/cause-lists/official/sync", {
    method: "POST",
    body: payload,
  });
}

export function ingestOfficialCauseList(payload: {
  court_name: string;
  bench_name?: string | null;
  listing_date: string;
  list_type: "daily" | "supplementary" | "advance" | "urgent" | "revised" | "civil" | "criminal";
  source_name?: string;
  source_url?: string | null;
  entries: Array<{
    cnr_number?: string | null;
    case_type?: string | null;
    case_number?: string | null;
    case_year?: number | null;
    case_title?: string | null;
    item_number?: string | null;
    court_number?: string | null;
    judge_name?: string | null;
  }>;
}) {
  return apiRequest<OfficialCauseListSnapshotRecord>("/api/cause-lists/official/ingest", {
    method: "POST",
    body: payload,
  });
}

export function overrideOfficialCauseListEntry(
  entryId: string,
  payload: {
    item_number?: string | null;
    court_number?: string | null;
    judge_name?: string | null;
    matter_id?: string | null;
    match_status?: "matched" | "needs_review" | "no_match" | null;
  },
) {
  return apiRequest<OfficialCauseListEntryRecord>(
    `/api/cause-lists/official/entries/${encodeURIComponent(entryId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export interface OfficialCauseListProviderRecord {
  provider_key: string;
  display_name: string;
  forum_scope: string;
  automation_mode: string;
  requires_captcha: boolean;
  configured: boolean;
  enabled: boolean;
  cost_note: string;
  reason: string | null;
}

export interface OfficialCauseListProvidersResponse {
  live_sync_enabled: boolean;
  instant_notify_enabled: boolean;
  default_listing_date: string;
  peak_schedule_ist: string;
  providers: OfficialCauseListProviderRecord[];
}

export interface OfficialCauseListNotificationSummaryRecord {
  changes_detected: number;
  change_kinds: Record<string, number>;
  intents_enqueued: number;
  intents_dispatched: number;
  channel_counts: Record<string, number>;
  portal_intents_enqueued: number;
}

export interface OfficialCauseListAutoSyncResponse {
  listing_date: string;
  snapshots: OfficialCauseListSnapshotRecord[];
  direct_official_covered_cnrs?: number;
  ecourtsindia_cnrs_checked: number;
  ecourtsindia_cache_hits: number;
  ecourtsindia_provider_calls: number;
  ecourtsindia_skipped_reason: string | null;
  public_feeds_checked: string[];
  public_feeds_refused: Record<string, string>;
  notifications: OfficialCauseListNotificationSummaryRecord;
  checked_at: string;
}

export function fetchOfficialCauseListProviders() {
  return apiRequest<OfficialCauseListProvidersResponse>("/api/cause-lists/official/providers");
}

export function autoSyncOfficialCauseLists(payload: {
  listing_date?: string | null;
  court_name?: string | null;
  list_type?: "daily" | "supplementary" | "advance" | "urgent" | "revised" | "civil" | "criminal";
  include_supplementary?: boolean;
  include_ecourtsindia_batch?: boolean;
  include_public_feeds?: boolean;
  notify_portal_clients?: boolean;
}) {
  return apiRequest<OfficialCauseListAutoSyncResponse>("/api/cause-lists/official/auto-sync", {
    method: "POST",
    body: payload,
  });
}

// --- Real-Time Cause-List Watchlist, Twice-Daily Digest & Live Display Boards ---

export type CauseListWatchKind = "advocate" | "firm" | "party";

export interface CauseListWatchlistItemRecord {
  id: string;
  watch_kind: CauseListWatchKind;
  term: string;
  created_at: string;
}

export interface CauseListWatchlistResponse {
  items: CauseListWatchlistItemRecord[];
}

export function fetchCauseListWatchlist() {
  return apiRequest<CauseListWatchlistResponse>("/api/cause-lists/official/watchlist");
}

export function updateCauseListWatchlist(
  items: Array<{ watch_kind: CauseListWatchKind; term: string }>,
) {
  return apiRequest<CauseListWatchlistResponse>("/api/cause-lists/official/watchlist", {
    method: "PUT",
    body: { items },
  });
}

export interface CauseListDigestEntryRecord {
  matter_id: string | null;
  matter_code: string;
  case_number: string;
  case_title: string;
  court_number: string | null;
  item_number: string | null;
  judge_name: string | null;
  list_type: string;
  source: string;
}

export interface CauseListDigestCourtGroup {
  court_name: string;
  entries: CauseListDigestEntryRecord[];
}

export interface CauseListDigestPreviewResponse {
  listing_date: string;
  slot: "morning" | "evening";
  company_name: string;
  total_matters: number;
  subject: string;
  plain_text_body: string;
  groups: CauseListDigestCourtGroup[];
}

export function fetchCauseListDigestPreview(params?: {
  listing_date?: string | null;
  slot?: "auto" | "morning" | "evening";
}) {
  const sp = new URLSearchParams();
  if (params?.listing_date) sp.set("listing_date", params.listing_date);
  if (params?.slot) sp.set("slot", params.slot);
  const qs = sp.toString();
  return apiRequest<CauseListDigestPreviewResponse>(
    `/api/cause-lists/official/digest-preview${qs ? `?${qs}` : ""}`,
  );
}

export interface LiveDisplayBoardCourtItem {
  portal_key: string;
  court_name: string;
  bench_name: string | null;
  court_number: string;
  running_item_number: string | null;
  running_case_number: string | null;
  running_case_title: string | null;
  session_status: string;
  source_url: string;
  updated_at: string;
}

export interface LiveDisplayBoardMatterMatch {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  court_name: string;
  court_number: string;
  listed_item_number: string;
  running_item_number: string | null;
  items_away: number | null;
  proximity_status: "on_board" | "approaching" | "waiting" | "passed" | "unknown";
  source_url: string;
}

export interface LiveDisplayBoardResponse {
  listing_date: string;
  checked_at: string;
  from_cache: boolean;
  portals_checked: string[];
  portals_unavailable: Record<string, string>;
  courtrooms: LiveDisplayBoardCourtItem[];
  matched_matters: LiveDisplayBoardMatterMatch[];
  notifications: OfficialCauseListNotificationSummaryRecord;
}

export function fetchLiveDisplayBoards(params?: {
  listing_date?: string | null;
  refresh?: boolean;
}) {
  const sp = new URLSearchParams();
  if (params?.listing_date) sp.set("listing_date", params.listing_date);
  if (params?.refresh) sp.set("refresh", "true");
  const qs = sp.toString();
  return apiRequest<LiveDisplayBoardResponse>(`/api/cause-lists/display-boards${qs ? `?${qs}` : ""}`);
}

export function pollLiveDisplayBoards(listingDate?: string | null) {
  const sp = new URLSearchParams();
  if (listingDate) sp.set("listing_date", listingDate);
  const qs = sp.toString();
  return apiRequest<LiveDisplayBoardResponse>(
    `/api/cause-lists/display-boards/poll${qs ? `?${qs}` : ""}`,
    { method: "POST" },
  );
}

// --- P2-002: Outside Counsel Directory Search (Workspace + External Suggestions) ---

export interface WorkspaceCounselSearchHit {
  id: string;
  name: string;
  firm_name: string | null;
  primary_contact_name: string | null;
  city: string | null;
  state: string | null;
  courts: string[];
  practice_areas: string[];
  email: string | null;
  phone: string | null;
  status: string;
  source: "workspace";
}

export interface ExternalCounselSuggestionRecord {
  directory_id: string;
  name: string;
  firm_name: string;
  city: string;
  state: string;
  courts: string[];
  practice_areas: string[];
  contact_email: string | null;
  contact_phone: string | null;
  website_url: string;
  source_name: string;
  source_url: string;
  experience_summary: string;
  already_in_workspace: boolean;
  existing_counsel_id: string | null;
}

export interface OutsideCounselDirectorySearchResponse {
  query: string;
  workspace_results: WorkspaceCounselSearchHit[];
  external_suggestions: ExternalCounselSuggestionRecord[];
  external_directory_url: string;
  external_source_note: string;
}

export function searchOutsideCounselDirectory(params: {
  q?: string;
  city?: string;
  practice_area?: string;
  court?: string;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.city) sp.set("city", params.city);
  if (params.practice_area) sp.set("practice_area", params.practice_area);
  if (params.court) sp.set("court", params.court);
  if (params.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return apiRequest<OutsideCounselDirectorySearchResponse>(
    `/api/outside-counsel/search${qs ? `?${qs}` : ""}`,
  );
}

export function importAndAssignExternalCounsel(payload: {
  name: string;
  firm_name?: string | null;
  city?: string | null;
  state?: string | null;
  courts?: string[];
  practice_areas?: string[];
  email?: string | null;
  phone?: string | null;
  source_name?: string | null;
  source_url?: string | null;
  matter_id?: string | null;
  role_summary?: string;
}) {
  return apiRequest<{
    counsel_id: string;
    name: string;
    firm_name: string | null;
    created_new: boolean;
    assigned_to_matter: boolean;
    assignment_id: string | null;
  }>("/api/outside-counsel/import-and-assign", {
    method: "POST",
    body: payload,
  });
}

// --- P2-003: Matter Portfolio Report Customisable Columns ---

export interface PortfolioReportColumnSpec {
  key: string;
  label: string;
  default_enabled: boolean;
  enabled: boolean;
}

export interface PortfolioReportColumnsResponse {
  columns: PortfolioReportColumnSpec[];
  selected_columns: string[];
}

export interface PortfolioReportPreviewResponse {
  generated_at: string;
  columns: PortfolioReportColumnSpec[];
  selected_columns: string[];
  total_rows: number;
  rows: Array<Record<string, string>>;
}

export function fetchPortfolioReportColumns() {
  return apiRequest<PortfolioReportColumnsResponse>("/api/matters/portfolio-report/columns");
}

export function savePortfolioReportColumns(selectedColumns: string[]) {
  return apiRequest<PortfolioReportColumnsResponse>("/api/matters/portfolio-report/columns", {
    method: "PUT",
    body: { selected_columns: selectedColumns },
  });
}

export function previewPortfolioReport(payload: {
  selected_columns?: string[];
  status?: string | null;
  court_name?: string | null;
  practice_area?: string | null;
  q?: string | null;
  include_disposed?: boolean;
}) {
  return apiRequest<PortfolioReportPreviewResponse>("/api/matters/portfolio-report/preview", {
    method: "POST",
    body: payload,
  });
}

export function exportPortfolioReportFile(payload: {
  selected_columns?: string[];
  status?: string | null;
  court_name?: string | null;
  practice_area?: string | null;
  q?: string | null;
  include_disposed?: boolean;
  format: "pdf" | "xlsx" | "csv";
}): Promise<void> {
  return downloadApiFileWithPost(
    "/api/matters/portfolio-report/export",
    payload,
    `matter-portfolio-report.${payload.format}`,
  );
}
