import {
  apiDownloadRequest,
  apiRequest,
  type ApiBlobData,
  type FetchedBlob,
  fetchBlobWithTimeout,
  getCsrfHeaders,
} from "@/lib/api/client";
import { API_BASE_URL } from "@/lib/api/config";

export type ReviewColumnDataType =
  | "text"
  | "boolean"
  | "date"
  | "currency"
  | "enum"
  | "risk_rating";

export type CellReviewStatus = "pending" | "approved" | "flagged";
export type PartyStance =
  | "buyer"
  | "seller"
  | "customer"
  | "vendor"
  | "landlord"
  | "tenant"
  | "licensor"
  | "licensee"
  | "neutral";
export type ClauseTier = "preferred" | "fallback_1" | "fallback_2" | "walk_away";

export type ReviewColumnDefinition = {
  key: string;
  label: string;
  data_type: ReviewColumnDataType;
  extraction_instructions: string;
  enum_options?: string[] | null;
  section_hints?: string[] | null;
  risk_trigger_keywords?: string[] | null;
};

export type ReviewTableTemplateRecord = {
  template_key: string;
  name: string;
  practice_type: string;
  description: string;
  default_doc_classifications: string[];
  columns: ReviewColumnDefinition[];
};

export type VaultRecord = {
  id: string;
  company_id: string;
  linked_matter_id: string | null;
  linked_matter_title: string | null;
  linked_matter_code: string | null;
  created_by_membership_id: string | null;
  name: string;
  vault_code: string;
  practice_type: string;
  description: string | null;
  status: string;
  document_count: number;
  is_shared_external: boolean;
  can_delete?: boolean;
  created_at: string;
  updated_at: string;
};

export type VaultDeleteResponse = {
  deleted: boolean;
  vault_id: string;
  vault_code: string;
  name?: string;
  vault_name?: string;
  status: string;
  linked_matter_preserved: boolean;
  detached_shared_space_count: number;
};

export type VaultDocumentRecord = {
  id: string;
  company_id: string;
  vault_id: string;
  uploaded_by_membership_id: string | null;
  folder_path: string;
  filename: string;
  content_type: string;
  byte_size: number;
  content_sha256: string;
  page_count: number;
  char_count: number;
  doc_classification: string | null;
  processing_status: string;
  created_at: string;
  updated_at: string;
};

export type VaultPageEntry = {
  page_number: number;
  text: string;
  char_start: number;
  char_end: number;
  headings: string[];
};

export type VaultDocumentDetailResponse = VaultDocumentRecord & {
  extracted_text: string;
  pages: VaultPageEntry[];
};

export type VaultReviewTableRecord = {
  id: string;
  company_id: string;
  vault_id: string;
  created_by_membership_id: string | null;
  name: string;
  template_key: string | null;
  columns: ReviewColumnDefinition[];
  last_run_status: string;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
};

export type VaultDetailResponse = {
  vault: VaultRecord;
  documents: VaultDocumentRecord[];
  review_tables: VaultReviewTableRecord[];
};

export type VaultUploadSkippedItem = {
  filename: string;
  folder_path: string;
  reason: string;
  existing_document_id?: string | null;
};

export type VaultUploadResponse = {
  vault_id: string;
  uploaded: VaultDocumentRecord[];
  deduplicated_skipped: VaultUploadSkippedItem[];
  rejected: VaultUploadSkippedItem[];
  total_vault_documents: number;
};

export type VaultExtractionCellRecord = {
  id: string;
  company_id: string;
  review_table_id: string;
  vault_document_id: string;
  reviewed_by_membership_id: string | null;
  column_key: string;
  extracted_value: string | null;
  normalized_value_json: Record<string, unknown> | null;
  verbatim_quote: string | null;
  page_number: number | null;
  section_heading: string | null;
  confidence: number;
  risk_level: string | null;
  review_status: CellReviewStatus | string;
  reviewer_note: string | null;
  created_at: string;
  updated_at: string;
};

export type VaultMatrixSummaryStats = {
  total_cells: number;
  populated_cells: number;
  approved_cells: number;
  flagged_cells: number;
  pending_cells: number;
  high_risk_cells: number;
  total_char_indexed: number;
};

export type VaultReviewTableMatrixResponse = {
  table: VaultReviewTableRecord;
  documents: VaultDocumentRecord[];
  cells: VaultExtractionCellRecord[];
  summary_stats: VaultMatrixSummaryStats;
};

export type VaultCitationItem = {
  document_id: string;
  filename: string;
  folder_path: string;
  page_number: number;
  section_heading: string | null;
  citation_tag: string;
  verbatim_quote: string;
  relevance_score: number;
};

export type VaultAskResponse = {
  vault_id: string;
  question: string;
  answer: string;
  citations: VaultCitationItem[];
  searched_document_count: number;
  total_chars_scanned: number;
};

export type WordDiffToken = {
  op: "equal" | "insert" | "delete";
  text: string;
};

export type AuthorityEntry = {
  citation: string;
  category: "supreme_court" | "high_court_tribunal" | "statutes_rules";
  pinpoints: string[];
  occurrences: number;
  sample_context: string;
};

export type TableOfAuthoritiesResponse = {
  supreme_court_cases: AuthorityEntry[];
  high_court_tribunal_cases: AuthorityEntry[];
  statutes_and_rules: AuthorityEntry[];
  total_authorities: number;
  formatted_markdown: string;
};

export type PlaybookDeviationFinding = {
  finding_id: string;
  rule_name: string;
  clause_category: string;
  severity: "low" | "medium" | "high" | "critical";
  party_stance: string;
  status: "compliant" | "deviation" | "missing_protection";
  matched_paragraph_index: number | null;
  section_heading: string | null;
  original_excerpt: string;
  proposed_rewrite: string;
  negotiation_rationale: string;
  word_diff: WordDiffToken[];
  comment_id: number | null;
};

export type OoxmlRedlineInspectionReport = {
  insertion_count: number;
  deletion_count: number;
  comment_count: number;
  has_comments_xml_part: boolean;
  has_comments_relationship: boolean;
  has_comments_content_type: boolean;
  revisions: Array<{
    revision_id: string;
    kind: "insertion" | "deletion";
    author: string;
    date: string | null;
    text: string;
    paragraph_index: number;
  }>;
  comments: Array<{
    comment_id: string;
    author: string;
    date: string | null;
    text: string;
    anchored_text: string;
  }>;
};

export type PlaybookRedlineResponse = {
  filename: string;
  party_stance: string;
  contract_type_key: string;
  overall_risk_score: number;
  compliant_count: number;
  deviation_count: number;
  missing_protection_count: number;
  findings: PlaybookDeviationFinding[];
  ooxml_inspection: OoxmlRedlineInspectionReport;
  redlined_docx_base64: string;
  table_of_authorities: TableOfAuthoritiesResponse;
};

export type FirmClauseRecord = {
  id: string;
  company_id: string;
  created_by_membership_id: string | null;
  title: string;
  clause_category: string;
  contract_type_key: string | null;
  party_stance: string;
  tier: string;
  jurisdiction: string;
  clause_text: string;
  practice_note: string | null;
  negotiation_rationale: string | null;
  deal_metrics_json: Record<string, unknown> | null;
  tags_json: string[] | null;
  usage_count: number;
  is_approved: boolean;
  created_at: string;
  updated_at: string;
};

export type CorporatePrecedentSummary = {
  precedent_key: string;
  title: string;
  short_code: string;
  practice_group: string;
  contract_type_key: string;
  default_party_stance: string;
  governing_statutes: string[];
  stamp_duty_summary: string;
  section_count: number;
  summary: string;
};

export type CorporatePrecedentDetail = CorporatePrecedentSummary & {
  attorney_practice_notes: string[];
  statutory_checklist: Array<{
    statute_or_regulator: string;
    requirement: string;
    mandatory: boolean;
  }>;
  sections: Array<{
    section_number: string;
    heading: string;
    body: string;
    practice_note: string;
  }>;
  rendered_template_markdown: string;
};

export type InstantiatePrecedentResponse = {
  draft_id: string;
  version_id: string;
  matter_id: string;
  title: string;
  precedent_key: string;
  section_count: number;
  char_count: number;
};

export type MarketMetricPercentile = {
  metric_key: string;
  metric_label: string;
  unit: string;
  p25: number;
  p50_median: number;
  p75: number;
  p90: number;
  sample_size: number;
  firm_average: number | null;
  market_standard_band: string;
  off_market_threshold: string;
  rating_guidance: string;
};

export type CategoricalBenchmark = {
  metric_key: string;
  metric_label: string;
  sample_size: number;
  distribution: Array<{
    label: string;
    percentage: number;
    is_market_standard: boolean;
  }>;
};

export type MarketStandardsResponse = {
  contract_type_key: string;
  as_of_date: string;
  firm_clause_sample_count: number;
  vault_cell_sample_count: number;
  numeric_benchmarks: MarketMetricPercentile[];
  categorical_benchmarks: CategoricalBenchmark[];
};

// ---------------------------------------------------------------------------
// Vaults & Review Matrices API Calls
// ---------------------------------------------------------------------------

export function listVaultTemplates(): Promise<{ templates: ReviewTableTemplateRecord[] }> {
  return apiRequest("/api/vaults/templates");
}

export function listVaults(): Promise<{ vaults: VaultRecord[] }> {
  return apiRequest("/api/vaults/");
}

export function createVault(payload: {
  name: string;
  vault_code?: string | null;
  practice_type?: string;
  description?: string | null;
  linked_matter_id?: string | null;
  is_shared_external?: boolean;
}): Promise<VaultRecord> {
  return apiRequest("/api/vaults/", { method: "POST", body: payload });
}

export function getVaultDetail(vaultId: string): Promise<VaultDetailResponse> {
  return apiRequest(`/api/vaults/${encodeURIComponent(vaultId)}`);
}

export function deleteVault(vaultId: string): Promise<VaultDeleteResponse> {
  return apiRequest(`/api/vaults/${encodeURIComponent(vaultId)}`, {
    method: "DELETE",
  });
}

export function uploadVaultFiles(
  vaultId: string,
  files: File[],
  folderPath = "/",
): Promise<VaultUploadResponse> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  form.append("folder_path", folderPath);
  return apiRequest(`/api/vaults/${encodeURIComponent(vaultId)}/upload`, {
    method: "POST",
    body: form,
  });
}

export function getVaultDocumentDetail(
  vaultId: string,
  docId: string,
): Promise<VaultDocumentDetailResponse> {
  return apiRequest(
    `/api/vaults/${encodeURIComponent(vaultId)}/documents/${encodeURIComponent(docId)}`,
  );
}

export function createVaultReviewTable(
  vaultId: string,
  payload: {
    name: string;
    template_key?: string | null;
    custom_columns?: ReviewColumnDefinition[] | null;
    auto_run?: boolean;
  },
): Promise<VaultReviewTableMatrixResponse> {
  return apiRequest(`/api/vaults/${encodeURIComponent(vaultId)}/review-tables`, {
    method: "POST",
    body: payload,
  });
}

export function getVaultReviewTableMatrix(
  vaultId: string,
  tableId: string,
): Promise<VaultReviewTableMatrixResponse> {
  return apiRequest(
    `/api/vaults/${encodeURIComponent(vaultId)}/review-tables/${encodeURIComponent(tableId)}`,
  );
}

export function runVaultReviewTable(
  vaultId: string,
  tableId: string,
  options?: { signal?: AbortSignal },
): Promise<VaultReviewTableMatrixResponse> {
  return apiRequest(
    `/api/vaults/${encodeURIComponent(vaultId)}/review-tables/${encodeURIComponent(tableId)}/run`,
    { method: "POST", signal: options?.signal },
  );
}

export function updateVaultCellReview(
  vaultId: string,
  cellId: string,
  payload: {
    review_status: CellReviewStatus;
    reviewer_note?: string | null;
    extracted_value?: string | null;
  },
): Promise<VaultExtractionCellRecord> {
  return apiRequest(
    `/api/vaults/${encodeURIComponent(vaultId)}/cells/${encodeURIComponent(cellId)}`,
    { method: "PATCH", body: payload },
  );
}

export function askVaultQuestion(
  vaultId: string,
  payload: { question: string; document_ids?: string[] | null },
  options?: { signal?: AbortSignal },
): Promise<VaultAskResponse> {
  return apiRequest(`/api/vaults/${encodeURIComponent(vaultId)}/ask`, {
    method: "POST",
    body: payload,
    signal: options?.signal,
  });
}

export function downloadVaultMatrixXlsx(
  vaultId: string,
  tableId: string,
): Promise<ApiBlobData> {
  return apiDownloadRequest(
    `/api/vaults/${encodeURIComponent(vaultId)}/review-tables/${encodeURIComponent(tableId)}/export.xlsx`,
  );
}

// ---------------------------------------------------------------------------
// Firm Knowledge, Clause Bank, 26 Precedents, Market Standards & OOXML Redliner
// ---------------------------------------------------------------------------

export function listFirmClauses(params?: {
  clause_category?: string;
  party_stance?: string;
  tier?: string;
  contract_type_key?: string;
  q?: string;
}): Promise<{ clauses: FirmClauseRecord[]; total_count: number }> {
  const qs = new URLSearchParams();
  if (params?.clause_category) qs.set("clause_category", params.clause_category);
  if (params?.party_stance) qs.set("party_stance", params.party_stance);
  if (params?.tier) qs.set("tier", params.tier);
  if (params?.contract_type_key) qs.set("contract_type_key", params.contract_type_key);
  if (params?.q) qs.set("q", params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest(`/api/knowledge/clauses${suffix}`);
}

export function createFirmClause(payload: {
  title: string;
  clause_category: string;
  contract_type_key?: string | null;
  party_stance?: PartyStance;
  tier?: ClauseTier;
  jurisdiction?: string;
  clause_text: string;
  practice_note?: string | null;
  negotiation_rationale?: string | null;
}): Promise<FirmClauseRecord> {
  return apiRequest("/api/knowledge/clauses", { method: "POST", body: payload });
}

export function mineClausesFromDocument(payload: {
  document_text?: string | null;
  docx_base64?: string | null;
  filename?: string;
  contract_type_key?: string | null;
  party_stance?: PartyStance;
  persist_to_bank?: boolean;
}): Promise<{
  detected_contract_type_key: string;
  persisted_count: number;
  clauses: FirmClauseRecord[];
}> {
  return apiRequest("/api/knowledge/clauses/mine", { method: "POST", body: payload });
}

export function listCorporatePrecedents(params?: {
  practice_group?: string;
  q?: string;
}): Promise<{ precedents: CorporatePrecedentSummary[]; total_count: number }> {
  const qs = new URLSearchParams();
  if (params?.practice_group) qs.set("practice_group", params.practice_group);
  if (params?.q) qs.set("q", params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest(`/api/knowledge/precedents${suffix}`);
}

export function getCorporatePrecedentDetail(
  precedentKey: string,
): Promise<CorporatePrecedentDetail> {
  return apiRequest(`/api/knowledge/precedents/${encodeURIComponent(precedentKey)}`);
}

export function instantiatePrecedentToDraft(
  precedentKey: string,
  payload: {
    matter_id?: string | null;
    title?: string | null;
    party_a_name?: string | null;
    party_b_name?: string | null;
    governing_city?: string;
  },
): Promise<InstantiatePrecedentResponse> {
  return apiRequest(
    `/api/knowledge/precedents/${encodeURIComponent(precedentKey)}/instantiate`,
    { method: "POST", body: payload },
  );
}

export function getMarketStandardsBenchmarks(
  contractTypeKey?: string,
): Promise<MarketStandardsResponse> {
  const qs = contractTypeKey ? `?contract_type_key=${encodeURIComponent(contractTypeKey)}` : "";
  return apiRequest(`/api/knowledge/market-standards${qs}`);
}

export function runOoxmlPlaybookRedline(payload: {
  contract_text?: string | null;
  docx_base64?: string | null;
  filename?: string;
  party_stance?: PartyStance;
  contract_type_key?: string;
  playbook_id?: string | null;
  author_name?: string;
}): Promise<PlaybookRedlineResponse> {
  return apiRequest("/api/knowledge/ooxml/playbook-redline", {
    method: "POST",
    body: payload,
  });
}

export function downloadOoxmlPlaybookRedlineDocx(payload: {
  contract_text?: string | null;
  docx_base64?: string | null;
  filename?: string;
  party_stance?: PartyStance;
  contract_type_key?: string;
  playbook_id?: string | null;
  author_name?: string;
}): Promise<FetchedBlob> {
  return fetchBlobWithTimeout(
    `${API_BASE_URL}/api/knowledge/ooxml/playbook-redline/download.docx`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...getCsrfHeaders(),
      },
      body: JSON.stringify(payload),
    },
  );
}

export function importDocxToDraft(payload: {
  docx_base64: string;
  filename?: string;
  title?: string | null;
  matter_id?: string | null;
}): Promise<{
  draft_id: string;
  version_id: string;
  matter_id: string;
  title: string;
  paragraph_count: number;
  heading_count: number;
  table_count: number;
  defined_terms: string[];
  markdown_body: string;
}> {
  return apiRequest("/api/knowledge/ooxml/import-to-draft", {
    method: "POST",
    body: payload,
  });
}

export function generateTableOfAuthorities(payload: {
  text?: string | null;
  docx_base64?: string | null;
}): Promise<TableOfAuthoritiesResponse> {
  return apiRequest("/api/knowledge/ooxml/table-of-authorities", {
    method: "POST",
    body: payload,
  });
}
