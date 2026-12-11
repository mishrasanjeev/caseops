import type { AuthoritySearchResult } from "@/lib/api/endpoints";
import { apiRequest } from "@/lib/api/client";
import type { CitationSignalColor } from "@/lib/citation-treatment";

export type CitationTreatmentSample = {
  citing_authority_document_id: string;
  citing_title: string | null;
  citing_neutral_citation: string | null;
  citation_text: string;
  treatment: string;
  signal_color: CitationSignalColor;
  signal_label: string;
  confidence: number | null;
  evidence_text: string | null;
  citing_court_name: string | null;
  citing_forum_level: string | null;
  citing_bench_name: string | null;
  citing_bench_strength: number | null;
  citing_decision_date: string | null;
  proposition_text: string | null;
  paragraph_ref: string | null;
  statute_section_id: string | null;
  statutory_outcome: string | null;
};

export type CitationTreatmentBucket = {
  treatment: string;
  signal_color: CitationSignalColor;
  signal_label: string;
  count: number;
  samples: CitationTreatmentSample[];
};

export type PropositionTreatmentSummary = {
  proposition_text: string | null;
  paragraph_ref: string | null;
  signal_color: CitationSignalColor;
  signal_label: string;
  is_mixed: boolean;
  present_colors: CitationSignalColor[];
  treatments: string[];
  citing_count: number;
  sample_citing_authority_id: string | null;
  sample_citing_title: string | null;
};

export type StatutoryTreatmentSummary = {
  statute_section_id: string | null;
  statute_name: string | null;
  section_number: string | null;
  statutory_outcome: string;
  signal_color: CitationSignalColor;
  signal_label: string;
  citing_count: number;
  sample_citing_authority_id: string | null;
  sample_citing_title: string | null;
};

export type AuthorityTreatmentSummary = {
  authority_document_id: string;
  total_incoming: number;
  adverse_count: number;
  has_adverse_treatment: boolean;
  worst_treatment: string | null;
  signal_color: CitationSignalColor;
  signal_label: string;
  is_mixed: boolean;
  present_colors: CitationSignalColor[];
  counts_by_treatment: Record<string, number>;
  buckets: CitationTreatmentBucket[];
  proposition_treatments: PropositionTreatmentSummary[];
  statutory_treatments: StatutoryTreatmentSummary[];
};

/**
 * Extended search-result shape carrying the full CaseOps Shepard's-style
 * citation signal returned by POST /api/authorities/search. Fields are optional
 * so legacy test fixtures remain compatible.
 */
export type AuthoritySearchResultWithSignal = AuthoritySearchResult & {
  signal_color?: CitationSignalColor;
  signal_label?: string;
  is_mixed_treatment?: boolean;
  present_signal_colors?: CitationSignalColor[];
  treatment_counts?: Record<string, number>;
  total_incoming_citations?: number;
};

export async function fetchAuthorityTreatmentSummary(
  authorityId: string,
  options: { signal?: AbortSignal } = {},
): Promise<AuthorityTreatmentSummary> {
  return apiRequest(
    `/api/authorities/${encodeURIComponent(authorityId)}/treatments`,
    { signal: options.signal },
  );
}

export type CorpusLanguageOption = {
  code: string;
  label: string;
};

/**
 * All languages supported by the CaseOps legal corpus (aligned with
 * KNOWN_LANGUAGE_TAGS in services/authority_search_defaults.py).
 */
export const CORPUS_LANGUAGE_OPTIONS: readonly CorpusLanguageOption[] = [
  { code: "any", label: "All languages" },
  { code: "en", label: "English" },
  { code: "hin", label: "Hindi" },
  { code: "mar", label: "Marathi" },
  { code: "guj", label: "Gujarati" },
  { code: "tam", label: "Tamil" },
  { code: "tel", label: "Telugu" },
  { code: "kan", label: "Kannada" },
  { code: "ben", label: "Bengali" },
  { code: "pun", label: "Punjabi" },
  { code: "mal", label: "Malayalam" },
  { code: "ori", label: "Odia" },
  { code: "asm", label: "Assamese" },
  { code: "urd", label: "Urdu" },
  { code: "nep", label: "Nepali" },
  { code: "san", label: "Sanskrit" },
  { code: "kok", label: "Konkani" },
  { code: "kha", label: "Khasi" },
  { code: "gar", label: "Garo" },
];

export function corpusLanguageLabel(code: string): string {
  const normalized = code.trim().toLowerCase();
  const hit = CORPUS_LANGUAGE_OPTIONS.find((item) => item.code === normalized);
  return hit ? hit.label : code;
}
