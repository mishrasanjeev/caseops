import type { ProviderAdapterContractRecord } from "./schemas-admin";
import type { MatterAuditEvent } from "./schemas-matters";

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

export type IpPortfolioCounts = {
  total: number;
  complete_records: number;
  incomplete_records: number;
  unconfirmed_deadline_records: number;
  overdue_records: number;
  stale_sync_records: number;
  sync_failure_records: number | null;
  registry_sync_state: "available" | "unavailable";
};

export type IpPortfolioResponse = {
  rows: IpPortfolioRow[];
  counts?: IpPortfolioCounts | null;
  filters: IpPortfolioFilters;
  limit: number;
  next_cursor: string | null;
};

export type IpDocumentListParams = {
  includeHistory?: boolean;
  limit?: number;
  cursor?: string | null;
  include_total?: boolean;
  signal?: AbortSignal;
};

export type IpDocumentListResponse = {
  items: IpDocument[];
  total?: number | null;
  next_cursor?: string | null;
};

export type IpDocketAuditFilters = {
  limit?: number;
  offset?: number;
  cursor?: string | null;
  include_total?: boolean;
};

export type IpDocketAuditList = {
  ip_docket_id: string;
  events: MatterAuditEvent[];
  total?: number | null;
  limit: number;
  offset: number;
  next_cursor?: string | null;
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
 * One page (`limit` rows from `offset` or keyset cursor) of each watch list.
 * Every `*_total` counts the whole visible list when `include_total` is true,
 * so a reader states "N of M" and pages instead of silently stopping.
 */
export type IpWatchWorkspacePageParams = {
  offset?: number;
  limit?: number;
  profiles_cursor?: string | null;
  hits_cursor?: string | null;
  publications_cursor?: string | null;
  include_total?: boolean;
};

export type IpWatchWorkspace = {
  limit: number;
  offset: number;
  profiles: IpWatchProfile[];
  profile_total?: number | null;
  /** Visible profiles that are not running. */
  paused_profile_total?: number | null;
  next_profiles_cursor?: string | null;
  /** Hits on every visible profile in scope, newest first. */
  hits: IpWatchHit[];
  hit_total?: number | null;
  next_hits_cursor?: string | null;
  /** The profiles these hits were compared with when they are on another page. */
  hit_profiles: IpWatchProfile[];
  /** Hit-linked entries plus this page of recorded entries, hits or not. */
  publications: IpJournalPublication[];
  publication_total?: number | null;
  next_publications_cursor?: string | null;
  /** The most recent `ingestion_run_limit` runs of `ingestion_run_total`. */
  ingestion_runs: IpJournalIngestionRun[];
  ingestion_run_total?: number | null;
  ingestion_run_limit: number;
  handoffs: IpWatchHandoff[];
  /** Visible profiles a capture is compared with, firm-wide; 0 means intake cannot run. */
  intake_profile_count?: number | null;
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
  source_still_linked?: boolean;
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

export type IpDocumentTaxonomy = {
  taxonomy_version: string;
  entries: Array<{ key: string; label: string; is_active: boolean; version: number }>;
};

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

export type IpResponsibilityAssignmentInput = {
  membership_id: string;
  role: "primary" | "backup" | "supervisor" | "docketing";
  accepted: boolean;
  replacement_source: string;
  escalation_policy: Record<string, unknown>;
};

export type IpPostRegistrationActionKind =
  | "stage_update"
  | "parallel_proceeding_link"
  | "interim_stay"
  | "stay_lifted"
  | "order_recorded"
  | "closure"
  | "disposition_candidate"
  | "disposition_review";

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
  correction_count?: number;
  last_corrected_at?: string | null;
  correction_reason?: string | null;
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

export type IpAccessSubjectType = "membership" | "team";

export type IpAccessChangeAction =
  | "set_restricted"
  | "grant"
  | "update_grant"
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
