import { apiRequest } from "@/lib/api/client";
import { downloadApiFileWithPost } from "@/lib/api/endpoints-shared";

export type CompanyLitigationRoleFilter =
  | "all"
  | "filed_against"
  | "filed_by"
  | "both"
  | "mentioned";

export type CompanyLitigationStatusFilter = "all" | "pending" | "disposed";

export type CompanyLitigationForumFilter =
  | "all"
  | "supreme_court"
  | "high_court"
  | "lower_court"
  | "tribunal";

export type CompanyLitigationSourceKind =
  | "live_ecourts"
  | "judgments_corpus"
  | "official_cause_list"
  | "workspace_matter"
  | "tracked_case";

export interface CompanyLitigationSearchRequest {
  company_name: string;
  aliases?: string[];
  party_role?: CompanyLitigationRoleFilter;
  status?: CompanyLitigationStatusFilter;
  forum_level?: CompanyLitigationForumFilter;
  state?: string | null;
  court_name?: string | null;
  case_type?: string | null;
  year_from?: number | null;
  year_to?: number | null;
  advocate_name?: string | null;
  judge_name?: string | null;
  act_section?: string | null;
  include_live_ecourts?: boolean;
  include_judgments_corpus?: boolean;
  include_official_cause_lists?: boolean;
  include_workspace?: boolean;
  page?: number;
  page_size?: number;
}

export interface CompanyLitigationFacetItem {
  key: string;
  label: string;
  count: number;
}

export interface CompanyLitigationFacets {
  by_forum: CompanyLitigationFacetItem[];
  by_status: CompanyLitigationFacetItem[];
  by_party_role: CompanyLitigationFacetItem[];
  by_state: CompanyLitigationFacetItem[];
  by_court: CompanyLitigationFacetItem[];
  by_year: CompanyLitigationFacetItem[];
}

export interface CompanyLitigationSummary {
  total_records_returned: number;
  total_filtered_records: number;
  live_ecourts_total_hits: number;
  live_ecourts_has_next_page: boolean;
  live_ecourts_served_from_cache: boolean;
  live_ecourts_status:
    | "live"
    | "cached"
    | "disabled"
    | "unconfigured"
    | "blocked_by_policy"
    | "unavailable"
    | "skipped";
  live_ecourts_message: string | null;
  filed_against_count: number;
  filed_by_count: number;
  both_roles_count: number;
  mentioned_count: number;
  pending_count: number;
  disposed_count: number;
  workspace_tracked_count: number;
  source_counts: Record<string, number>;
}

export interface CompanyLitigationRecord {
  record_id: string;
  sources: CompanyLitigationSourceKind[];
  primary_source: CompanyLitigationSourceKind;
  case_title: string;
  cnr_number: string | null;
  case_number: string | null;
  case_type: string | null;
  court_name: string;
  court_code: string | null;
  state: string | null;
  forum_level: "supreme_court" | "high_court" | "lower_court" | "tribunal";
  party_role: "filed_against" | "filed_by" | "both" | "mentioned";
  matched_variants: string[];
  petitioners: string[];
  respondents: string[];
  status_bucket: "pending" | "disposed" | "unknown";
  current_status: string | null;
  current_stage: string | null;
  filing_date: string | null;
  decision_date: string | null;
  next_hearing_on: string | null;
  case_year: number | null;
  judge_name: string | null;
  advocates: string[];
  acts: string[];
  outcome_label: string | null;
  workspace_matter_id: string | null;
  workspace_matter_code: string | null;
  tracked_case_id: string | null;
  authority_document_id: string | null;
  source_label: string;
  source_url: string | null;
}

export interface CompanyLitigationSearchResponse {
  company_name: string;
  searched_variants: string[];
  page: number;
  page_size: number;
  total_pages: number;
  has_next_page: boolean;
  summary: CompanyLitigationSummary;
  facets: CompanyLitigationFacets;
  results: CompanyLitigationRecord[];
  generated_at: string;
}

export function searchCompanyLitigation(
  payload: CompanyLitigationSearchRequest,
): Promise<CompanyLitigationSearchResponse> {
  return apiRequest<CompanyLitigationSearchResponse>("/api/case-tracking/company-search", {
    method: "POST",
    body: payload,
  });
}

export function exportCompanyLitigationCsv(
  payload: CompanyLitigationSearchRequest,
): Promise<void> {
  const safeSlug =
    payload.company_name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "company";
  return downloadApiFileWithPost(
    "/api/case-tracking/company-search/export-csv",
    payload,
    `caseops-litigation-${safeSlug}.csv`,
  );
}
