import type { CitationSignalColor } from "@/lib/citation-treatment";

import { apiRequest } from "./client";

export type CrosswalkCodePair = "ipc_bns" | "crpc_bnss" | "iea_bsa";
export type CrosswalkCodePairFilter = "all" | CrosswalkCodePair;
export type CrosswalkChangeCategory =
  | "renumbered"
  | "consolidated_with_changes"
  | "modified_safeguards_or_penalties"
  | "substantively_reframed";

export type HydratedCrosswalkProvision = {
  statute_id: string;
  statute_short_name: string;
  statute_long_name: string;
  era: "old" | "new";
  section_number: string;
  canonical_section: string;
  base_section_number: string;
  matched_db_section_number: string | null;
  section_id: string | null;
  hydrated_from_parent: boolean;
  heading: string | null;
  section_text: string | null;
  verification_status: string;
  is_verified_text: boolean;
  legal_status: string;
  section_url: string | null;
};

export type CrosswalkWordDiffSummary = {
  old_word_count: number;
  new_word_count: number;
  unchanged_word_count: number;
  added_word_count: number;
  removed_word_count: number;
  similarity_ratio: number;
  added_terms_sample: string[];
  removed_terms_sample: string[];
  summary_text: string;
};

export type StatuteCrosswalkEntry = {
  id: string;
  code_pair: CrosswalkCodePair;
  code_pair_label: string;
  topic: string;
  change_category: CrosswalkChangeCategory;
  change_label: string;
  change_summary: string;
  effective_date: string;
  old_provision: HydratedCrosswalkProvision;
  new_provision: HydratedCrosswalkProvision;
  word_diff: CrosswalkWordDiffSummary | null;
};

export type StatuteCrosswalkListResponse = {
  code_pair: CrosswalkCodePairFilter;
  query: string | null;
  total: number;
  limit: number;
  offset: number;
  effective_date: string;
  entries: StatuteCrosswalkEntry[];
};

export type StatuteSectionCrosswalkResponse = {
  statute_id: string;
  statute_short_name: string;
  queried_section_number: string;
  normalized_section_number: string;
  direction: "old_to_new" | "new_to_old" | "not_applicable";
  effective_date: string;
  mappings: StatuteCrosswalkEntry[];
};

export type AuthorityForumLevel =
  | "lower_court"
  | "high_court"
  | "supreme_court"
  | "tribunal";

export type QuoteVerificationStatus =
  | "exact_match"
  | "ellipsis_omission_risk"
  | "quote_mismatch"
  | "source_not_in_corpus";

export type CounterAuthorityReason =
  | "overrules_opponent_authority"
  | "questions_opponent_authority"
  | "distinguishes_opponent_authority"
  | "binding_counter_precedent";

export type BriefAnalysisRequest = {
  title?: string | null;
  brief_text: string;
  forum_level?: AuthorityForumLevel | null;
  court_name?: string | null;
  matter_id?: string | null;
};

export type BriefFileExtractionResponse = {
  filename: string;
  file_extension: "pdf" | "docx" | "txt";
  byte_size: number;
  char_count: number;
  truncated: boolean;
  virus_scan_status: string;
  extracted_text: string;
};

export type BriefAnalysisSummaryKpis = {
  citations_audited: number;
  corpus_resolved_citations: number;
  unresolved_external_citations: number;
  supra_or_ibid_resolved: number;
  adverse_or_caution_signals: number;
  overruled_or_adverse_count: number;
  quotes_audited: number;
  exact_quote_matches: number;
  quote_discrepancies: number;
  statutes_extracted: number;
  new_code_crosswalk_matches: number;
  counter_authorities_found: number;
};

export type BriefAdverseCitingSample = {
  citing_authority_id: string;
  citing_title: string;
  citing_citation: string | null;
  citing_court_name: string | null;
  citing_decision_date: string | null;
  treatment: string;
  treatment_label: string;
  evidence_text: string | null;
};

export type BriefCitedAuthorityAuditItem = {
  citation_key: string;
  extracted_citation: string;
  party_title: string | null;
  reporter_or_neutral: string | null;
  occurrence_count: number;
  supra_mentions_resolved: number;
  context_excerpt: string;
  resolved_in_corpus: boolean;
  authority_document_id: string | null;
  resolved_title: string | null;
  court_name: string | null;
  forum_level: AuthorityForumLevel | null;
  decision_date: string | null;
  canonical_citation: string | null;
  signal_color: CitationSignalColor;
  signal_label: string;
  is_adverse: boolean;
  is_caution: boolean;
  worst_treatment: string | null;
  adverse_count: number;
  total_incoming_citations: number;
  adverse_citing_samples: BriefAdverseCitingSample[];
  viewer_href: string | null;
};

export type BriefQuoteAuditItem = {
  quote_index: number;
  quoted_text: string;
  attributed_citation: string;
  authority_document_id: string | null;
  resolved_authority_title: string | null;
  verification_status: QuoteVerificationStatus;
  verification_label: string;
  similarity_score: number | null;
  actual_corpus_passage: string | null;
  paragraph_ref: string | null;
  omitted_text: string | null;
  detected_qualifiers: string[];
  finding_note: string;
  viewer_href: string | null;
};

export type BriefStatuteAuditItem = {
  statute_id: string;
  statute_short_name: string;
  section_number: string;
  canonical_provision: string;
  occurrence_count: number;
  is_repealed_code: boolean;
  crosswalk_entries: StatuteCrosswalkEntry[];
};

export type BriefContestedProposition = {
  index: number;
  proposition_text: string;
  related_statutes: string[];
  related_citations: string[];
};

export type BriefCounterAuthorityItem = {
  authority_document_id: string;
  title: string;
  court_name: string;
  forum_level: AuthorityForumLevel;
  decision_date: string | null;
  citation: string | null;
  signal_color: CitationSignalColor;
  signal_label: string;
  recommendation_kind: CounterAuthorityReason;
  recommendation_label: string;
  addresses_proposition: string;
  targets_opponent_citation: string | null;
  verbatim_passage: string;
  viewer_href: string;
};

export type BriefAnalysisResponse = {
  title: string;
  generated_at: string;
  char_count: number;
  summary: BriefAnalysisSummaryKpis;
  contested_propositions: BriefContestedProposition[];
  cited_authorities: BriefCitedAuthorityAuditItem[];
  quote_audits: BriefQuoteAuditItem[];
  statute_references: BriefStatuteAuditItem[];
  counter_authorities: BriefCounterAuthorityItem[];
};

export const CROSSWALK_VERIFICATION_STATUS_LABELS: Record<string, string> = {
  verified_official: "Verified official text",
  verified_licensed: "Verified licensed text",
  unverified: "Verification pending",
  quarantined: "Quarantined",
  retired: "Retired",
  not_catalogued: "Catalog metadata only",
};

export const STATUTE_LEGAL_STATUS_LABELS: Record<string, string> = {
  enacted: "Enacted (current law)",
  repealed: "Repealed (retained historical edition)",
  advisory: "Advisory",
  draft: "Draft",
};

export const QUOTE_VERIFICATION_STATUS_LABELS: Record<QuoteVerificationStatus, string> = {
  exact_match: "Exact verbatim match",
  ellipsis_omission_risk: "Ellipsis omission risk",
  quote_mismatch: "Quote mismatch",
  source_not_in_corpus: "Source not in corpus",
};

export const COUNTER_AUTHORITY_REASON_LABELS: Record<CounterAuthorityReason, string> = {
  overrules_opponent_authority: "Overrules or displaces opponent authority",
  questions_opponent_authority: "Questions validity of opponent authority",
  distinguishes_opponent_authority: "Distinguishes or limits opponent authority",
  binding_counter_precedent: "Relevant counter-precedent on contested ground",
};

export const VIRUS_SCAN_STATUS_LABELS: Record<string, string> = {
  clean: "Clean",
  skipped: "Scan skipped",
  infected: "Infected",
  error: "Scanner unavailable",
};

export async function fetchStatuteCrosswalk(params: {
  codePair?: CrosswalkCodePairFilter;
  q?: string;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
} = {}): Promise<StatuteCrosswalkListResponse> {
  const search = new URLSearchParams();
  if (params.codePair && params.codePair !== "all") {
    search.set("code_pair", params.codePair);
  }
  if (params.q && params.q.trim()) {
    search.set("q", params.q.trim());
  }
  if (params.limit != null) {
    search.set("limit", String(params.limit));
  }
  if (params.offset != null) {
    search.set("offset", String(params.offset));
  }
  const qs = search.toString();
  const path = qs ? `/api/statutes/crosswalk?${qs}` : "/api/statutes/crosswalk";
  return apiRequest<StatuteCrosswalkListResponse>(path, {
    method: "GET",
    signal: params.signal,
  });
}

export async function fetchStatuteSectionCrosswalk(
  statuteId: string,
  sectionNumber: string,
  options?: { signal?: AbortSignal },
): Promise<StatuteSectionCrosswalkResponse> {
  return apiRequest<StatuteSectionCrosswalkResponse>(
    `/api/statutes/${encodeURIComponent(statuteId)}/sections/${encodeURIComponent(sectionNumber)}/crosswalk`,
    {
      method: "GET",
      signal: options?.signal,
    },
  );
}

export async function analyzeOpposingBrief(
  payload: BriefAnalysisRequest,
): Promise<BriefAnalysisResponse> {
  return apiRequest<BriefAnalysisResponse>("/api/research/brief-analysis/analyze", {
    method: "POST",
    body: payload,
  });
}

export async function extractOpposingBriefFile(
  file: File,
): Promise<BriefFileExtractionResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiRequest<BriefFileExtractionResponse>(
    "/api/research/brief-analysis/extract-file",
    {
      method: "POST",
      body: formData,
    },
  );
}
