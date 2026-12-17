import { apiRequest } from "@/lib/api/client";

export type CitationAliasRecord = {
  alias_kind: string;
  reporter_code: string;
  citation_display: string;
  normalized_alias: string;
  court_code: string | null;
  decision_year: number | null;
  is_primary: boolean;
  confidence: number;
  source: string;
};

export type CitationAliasResolveResponse = {
  resolved: boolean;
  query: string;
  normalized_query: string | null;
  matched_via: string | null;
  authority_document_id: string | null;
  title: string | null;
  court_name: string | null;
  neutral_citation: string | null;
  case_reference: string | null;
  decision_year: number | null;
  aliases: CitationAliasRecord[];
};

export type CitationAliasSyncResponse = {
  authority_document_id: string;
  synced_count: number;
  point_of_law_citations_updated: number;
  aliases: CitationAliasRecord[];
};

export type TribunalForumRecord = {
  code: string;
  full_name: string;
  short_label: string;
  parent_statute: string;
  appellate_forum: string;
  member_composition: string;
  principal_seat: string;
  benches: string[];
  docket_prefixes: string[];
  practice_domain: string;
};

export type TribunalRegistryListResponse = {
  total_count: number;
  tribunals: TribunalForumRecord[];
};

export type TribunalOrderParseResponse = {
  tribunal_code: string;
  tribunal_name: string;
  bench_location: string | null;
  docket_number: string | null;
  coram_judicial_members: string[];
  coram_technical_members: string[];
  statutory_provisions: string[];
  disposition_code: string;
  operative_summary: string;
};

export type StatuteVersionRecord = {
  id: string;
  statute_id: string;
  statute_section_id: string | null;
  section_number: string;
  version_label: string;
  effective_from: string;
  effective_to: string | null;
  amending_act_title: string | null;
  gazette_notification_ref: string | null;
  section_text: string;
  change_summary: string | null;
  source_url: string | null;
  is_current: boolean;
};

export type RedlineTokenRecord = {
  op: "unchanged" | "added" | "removed" | string;
  text: string;
};

export type RedlineDiffRecord = {
  tokens: RedlineTokenRecord[];
  added_word_count: number;
  removed_word_count: number;
  unchanged_word_count: number;
  similarity_ratio: number;
};

export type AvailableStatuteOption = {
  statute_id: string;
  short_name: string;
  long_name: string;
};

export type StatutePointInTimeResponse = {
  statute_id: string;
  statute_short_name: string;
  statute_long_name: string;
  section_number: string;
  as_of_date: string;
  compare_to_date: string | null;
  resolution_status: string;
  active_version: StatuteVersionRecord | null;
  compared_version: StatuteVersionRecord | null;
  redline: RedlineDiffRecord | null;
  timeline: StatuteVersionRecord[];
  available_sections: string[];
  available_statutes: AvailableStatuteOption[];
};

export type RegulatoryCircularRecord = {
  id: string;
  regulator_code: string;
  circular_number: string;
  title: string;
  document_kind: string;
  issue_date: string;
  effective_from: string | null;
  legal_status: string;
  superseded_by_ref: string | null;
  supersedes_refs: string[];
  related_statute_codes: string[];
  summary: string;
  body_text: string;
  source_url: string;
  content_sha256: string;
};

export type RegulatoryCircularListResponse = {
  total_count: number;
  circulars: RegulatoryCircularRecord[];
};

export type CircularSupersessionChainResponse = {
  focus_circular: RegulatoryCircularRecord;
  ancestors: RegulatoryCircularRecord[];
  successors: RegulatoryCircularRecord[];
  currently_in_force: RegulatoryCircularRecord | null;
  chain: RegulatoryCircularRecord[];
};

export type JudgeDoctrinalQuote = {
  doctrine_tag: string;
  quote_text: string;
  pinpoint_label: string;
  case_title: string;
  authority_document_id: string;
};

export type JudgeCitedAuthorityItem = {
  citation_text: string;
  authority_document_id: string | null;
  title: string;
  cite_count: number;
};

export type JudgeContextProfileRecord = {
  judge_name: string;
  court_name: string;
  total_decisions: number;
  authored_count: number;
  concurring_count: number;
  dissenting_count: number;
  dissent_rate: number;
  grant_count: number;
  grant_rate: number;
  wilson_ci_lower: number;
  wilson_ci_upper: number;
  top_cited_authorities: JudgeCitedAuthorityItem[];
  doctrinal_quotes: JudgeDoctrinalQuote[];
  motion_breakdown: Record<string, number>;
  sample_source: string;
};

export type JudgeContextAnalyticsResponse = {
  total_count: number;
  judges: JudgeContextProfileRecord[];
};

export type CounselBenchFamiliarityItem = {
  judge_name: string;
  appearances: number;
};

export type CounselFirmProfileRecord = {
  entity_key: string;
  display_name: string;
  designation: string;
  total_appearances: number;
  petitioner_appearances: number;
  respondent_appearances: number;
  petitioner_share: number;
  respondent_share: number;
  win_count: number;
  grant_rate: number;
  wilson_ci_lower: number;
  wilson_ci_upper: number;
  appearances_by_forum: Record<string, number>;
  bench_familiarity: CounselBenchFamiliarityItem[];
  top_motion_vehicles: string[];
  sample_source: string;
};

export type CounselFirmAnalyticsResponse = {
  total_count: number;
  counsel_entities: CounselFirmProfileRecord[];
};

export type MotionVehicleAnalyticsRecord = {
  motion_code: string;
  motion_label: string;
  court_scope: string;
  total_decided: number;
  granted_count: number;
  partial_grant_count: number;
  dismissed_count: number;
  grant_rate: number;
  partial_grant_rate: number;
  dismissal_rate: number;
  wilson_ci_lower: number;
  wilson_ci_upper: number;
  duration_sample_size: number;
  p25_days: number | null;
  p50_median_days: number | null;
  p75_days: number | null;
  p90_days: number | null;
  sample_source: string;
};

export type MotionVehicleAnalyticsResponse = {
  total_count: number;
  motions: MotionVehicleAnalyticsRecord[];
};

export const REGULATOR_LABELS: Record<string, string> = {
  RBI: "Reserve Bank of India (RBI)",
  SEBI: "SEBI",
  MCA: "Ministry of Corporate Affairs (MCA)",
  CBIC_GST: "CBIC / GST",
  IBBI: "IBBI",
};

export const CIRCULAR_STATUS_LABELS: Record<string, string> = {
  in_force: "In force",
  superseded: "Superseded",
  withdrawn: "Withdrawn",
};

export const CIRCULAR_KIND_LABELS: Record<string, string> = {
  master_direction: "Master Direction",
  master_circular: "Master Circular",
  regulatory_circular: "Regulatory Circular",
  gazette_notification: "Gazette Notification",
  gst_circular: "GST Circular",
  ibbi_circular: "IBBI Circular",
};

export const COUNSEL_DESIGNATION_LABELS: Record<string, string> = {
  senior_advocate: "Senior Advocate",
  law_firm: "Law Firm",
  advocate: "Advocate",
};

export const SAMPLE_SOURCE_LABELS: Record<string, string> = {
  live_corpus: "Live corpus",
  corpus_baseline: "Corpus baseline",
};

export const ALIAS_KIND_LABELS: Record<string, string> = {
  neutral_citation: "Neutral citation",
  reporter_citation: "Reporter citation",
  docket_tuple: "Docket tuple",
};

export const DISPOSITION_CODE_LABELS: Record<string, string> = {
  allowed: "Allowed",
  partly_allowed: "Partly allowed",
  admitted: "Admitted",
  dismissed: "Dismissed",
  rejected: "Rejected",
  quashed: "Quashed",
  remanded: "Remanded",
  penalty_imposed: "Penalty imposed",
  disposed: "Disposed",
};

export const RESOLUTION_STATUS_LABELS: Record<string, string> = {
  in_force_on_date: "In force on selected date",
  predates_enactment: "Predates enactment",
};

function buildQuery(params: Record<string, string | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v.trim() !== "") {
      search.set(k, v.trim());
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export async function resolveCitationAlias(
  citation: string,
): Promise<CitationAliasResolveResponse> {
  return apiRequest<CitationAliasResolveResponse>("/api/research-intel/aliases/resolve", {
    method: "POST",
    body: { citation },
  });
}

export async function syncAuthorityCitationAliases(
  authorityId: string,
): Promise<CitationAliasSyncResponse> {
  return apiRequest<CitationAliasSyncResponse>(
    `/api/research-intel/aliases/sync/${encodeURIComponent(authorityId)}`,
    { method: "POST" },
  );
}

export async function fetchAuthorityEditorialMetadata(
  authorityId: string,
): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(
    `/api/research-intel/editorial/${encodeURIComponent(authorityId)}`,
  );
}

export async function extractAuthorityEditorialMetadata(
  authorityId: string,
): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(
    `/api/research-intel/editorial/${encodeURIComponent(authorityId)}/extract`,
    { method: "POST" },
  );
}

export async function listTribunalRegistry(): Promise<TribunalRegistryListResponse> {
  return apiRequest<TribunalRegistryListResponse>("/api/research-intel/tribunals");
}

export async function parseTribunalOrder(payload: {
  order_text: string;
  tribunal_hint?: string | null;
}): Promise<TribunalOrderParseResponse> {
  return apiRequest<TribunalOrderParseResponse>("/api/research-intel/tribunals/parse-order", {
    method: "POST",
    body: payload,
  });
}

export async function fetchStatutePointInTime(params: {
  statuteId: string;
  asOfDate?: string;
  compareToDate?: string;
  sectionNumber?: string;
}): Promise<StatutePointInTimeResponse> {
  const qs = buildQuery({
    as_of_date: params.asOfDate,
    compare_to_date: params.compareToDate,
    section_number: params.sectionNumber,
  });
  return apiRequest<StatutePointInTimeResponse>(
    `/api/research-intel/statutes/${encodeURIComponent(params.statuteId)}/point-in-time${qs}`,
  );
}

export async function listRegulatoryCirculars(params?: {
  regulatorCode?: string;
  query?: string;
  legalStatus?: string;
}): Promise<RegulatoryCircularListResponse> {
  const qs = buildQuery({
    regulator_code: params?.regulatorCode,
    query: params?.query,
    legal_status: params?.legalStatus,
  });
  return apiRequest<RegulatoryCircularListResponse>(`/api/research-intel/circulars${qs}`);
}

export async function fetchCircularSupersessionChain(
  circularId: string,
): Promise<CircularSupersessionChainResponse> {
  return apiRequest<CircularSupersessionChainResponse>(
    `/api/research-intel/circulars/${encodeURIComponent(circularId)}/chain`,
  );
}

export async function fetchJudgeContextAnalytics(params?: {
  judgeName?: string;
  courtName?: string;
}): Promise<JudgeContextAnalyticsResponse> {
  const qs = buildQuery({
    judge_name: params?.judgeName,
    court_name: params?.courtName,
  });
  return apiRequest<JudgeContextAnalyticsResponse>(`/api/research-intel/analytics/judges${qs}`);
}

export async function fetchCounselFirmAnalytics(params?: {
  query?: string;
  courtName?: string;
}): Promise<CounselFirmAnalyticsResponse> {
  const qs = buildQuery({
    query: params?.query,
    court_name: params?.courtName,
  });
  return apiRequest<CounselFirmAnalyticsResponse>(`/api/research-intel/analytics/counsel${qs}`);
}

export async function fetchMotionVehicleAnalytics(params?: {
  courtName?: string;
  motionCode?: string;
}): Promise<MotionVehicleAnalyticsResponse> {
  const qs = buildQuery({
    court_name: params?.courtName,
    motion_code: params?.motionCode,
  });
  return apiRequest<MotionVehicleAnalyticsResponse>(`/api/research-intel/analytics/motions${qs}`);
}
