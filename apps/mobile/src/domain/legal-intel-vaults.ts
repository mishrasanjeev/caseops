import { ContractError } from "./contracts.ts";
import { multipartFilename } from "../files/api.ts";
import type { AuthorizedRequest } from "./repository.ts";

function jsonInit(
  method: string,
  body: unknown,
  signal?: AbortSignal,
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
}

function asObj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new ContractError(label);
  }
  return v as Record<string, unknown>;
}

function optObj(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function asArr<T>(v: unknown, map: (item: unknown) => T, max = 500): T[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map(map);
}

function reqStr(v: unknown, label: string): string {
  if (typeof v !== "string" || !v.trim()) throw new ContractError(label);
  return v;
}

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function rawStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function optNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asStrArr(v: unknown, max = 100): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, max)) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
  }
  return out;
}

function asNumMap(v: unknown, max = 50): Record<string, number> {
  const row = optObj(v);
  if (!row) return {};
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(row).slice(0, max)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (typeof val === "number" && Number.isFinite(val)) {
      out[key] = val;
    }
  }
  return out;
}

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

// ---------------------------------------------------------------------------
// 1. Vaults & AI Review Tables
// ---------------------------------------------------------------------------

export type CellReviewStatus = "pending" | "approved" | "flagged";

export type ReviewColumnDefinition = {
  key: string;
  label: string;
  data_type: string;
  extraction_instructions: string;
};

export type ReviewTableTemplate = {
  template_key: string;
  name: string;
  practice_type: string;
  description: string;
  columns: ReviewColumnDefinition[];
};

export type VaultRecord = {
  id: string;
  name: string;
  vault_code: string;
  practice_type: string;
  description: string | null;
  status: string;
  document_count: number;
  is_shared_external: boolean;
  linked_matter_id: string | null;
  linked_matter_title: string | null;
  linked_matter_code: string | null;
  can_delete: boolean;
  created_at: string | null;
  updated_at: string | null;
};

export type VaultDeleteResult = {
  vault_id: string;
  vault_name: string;
  deleted: boolean;
  linked_matter_preserved: boolean;
  status: string;
  message: string;
};

export type VaultDocument = {
  id: string;
  vault_id: string;
  folder_path: string;
  filename: string;
  content_type: string;
  byte_size: number;
  page_count: number;
  char_count: number;
  doc_classification: string | null;
  processing_status: string;
  created_at: string | null;
};

export type VaultPageEntry = {
  page_number: number;
  text: string;
  headings: string[];
};

export type VaultDocumentDetail = VaultDocument & {
  extracted_text: string;
  pages: VaultPageEntry[];
};

export type VaultReviewTable = {
  id: string;
  vault_id: string;
  name: string;
  template_key: string | null;
  columns: ReviewColumnDefinition[];
  last_run_status: string;
  last_run_at: string | null;
};

export type VaultDetail = {
  vault: VaultRecord;
  documents: VaultDocument[];
  review_tables: VaultReviewTable[];
};

export type VaultExtractionCell = {
  id: string;
  review_table_id: string;
  vault_document_id: string;
  column_key: string;
  extracted_value: string | null;
  verbatim_quote: string | null;
  page_number: number | null;
  section_heading: string | null;
  confidence: number;
  risk_level: string | null;
  review_status: string;
  reviewer_note: string | null;
};

export type VaultMatrixSummary = {
  total_cells: number;
  populated_cells: number;
  approved_cells: number;
  flagged_cells: number;
  pending_cells: number;
  high_risk_cells: number;
  total_char_indexed: number;
};

export type VaultReviewTableMatrix = {
  table: VaultReviewTable;
  documents: VaultDocument[];
  cells: VaultExtractionCell[];
  summary_stats: VaultMatrixSummary;
};

export type VaultCitation = {
  document_id: string;
  filename: string;
  folder_path: string;
  page_number: number;
  section_heading: string | null;
  citation_tag: string;
  verbatim_quote: string;
  relevance_score: number;
};

export type VaultAskAnswer = {
  vault_id: string;
  question: string;
  answer: string;
  citations: VaultCitation[];
  searched_document_count: number;
  total_chars_scanned: number;
};

function decodeReviewColumn(raw: unknown): ReviewColumnDefinition {
  const row = asObj(raw, "review column");
  return {
    key: reqStr(row.key, "review column key"),
    label: optStr(row.label) ?? reqStr(row.key, "review column key"),
    data_type: optStr(row.data_type) ?? "text",
    extraction_instructions: rawStr(row.extraction_instructions),
  };
}

export function decodeReviewTableTemplate(raw: unknown): ReviewTableTemplate {
  const row = asObj(raw, "review table template");
  return {
    template_key: reqStr(row.template_key, "template key"),
    name: reqStr(row.name, "template name"),
    practice_type: optStr(row.practice_type) ?? "general",
    description: rawStr(row.description),
    columns: asArr(row.columns, decodeReviewColumn, 40),
  };
}

export function decodeVault(raw: unknown): VaultRecord {
  const row = asObj(raw, "vault");
  return {
    id: reqStr(row.id, "vault id"),
    name: reqStr(row.name, "vault name"),
    vault_code: optStr(row.vault_code) ?? "VAULT",
    practice_type: optStr(row.practice_type) ?? "general",
    description: optStr(row.description),
    status: optStr(row.status) ?? "active",
    document_count: asNum(row.document_count, 0),
    is_shared_external: asBool(row.is_shared_external, false),
    linked_matter_id: optStr(row.linked_matter_id),
    linked_matter_title: optStr(row.linked_matter_title),
    linked_matter_code: optStr(row.linked_matter_code),
    can_delete: asBool(row.can_delete, false),
    created_at: optStr(row.created_at),
    updated_at: optStr(row.updated_at),
  };
}

function decodeVaultDocument(raw: unknown): VaultDocument {
  const row = asObj(raw, "vault document");
  return {
    id: reqStr(row.id, "vault document id"),
    vault_id: optStr(row.vault_id) ?? "",
    folder_path: optStr(row.folder_path) ?? "/",
    filename: reqStr(row.filename, "vault document filename"),
    content_type: optStr(row.content_type) ?? "application/octet-stream",
    byte_size: asNum(row.byte_size, 0),
    page_count: asNum(row.page_count, 0),
    char_count: asNum(row.char_count, 0),
    doc_classification: optStr(row.doc_classification),
    processing_status: optStr(row.processing_status) ?? "ready",
    created_at: optStr(row.created_at),
  };
}

export function decodeVaultDocumentDetail(raw: unknown): VaultDocumentDetail {
  const row = asObj(raw, "vault document detail");
  const base = decodeVaultDocument(row);
  return {
    ...base,
    extracted_text: rawStr(row.extracted_text),
    pages: asArr(
      row.pages,
      (p) => {
        const pr = asObj(p, "vault page");
        return {
          page_number: asNum(pr.page_number, 1),
          text: rawStr(pr.text),
          headings: asStrArr(pr.headings, 20),
        };
      },
      200,
    ),
  };
}

function decodeVaultReviewTable(raw: unknown): VaultReviewTable {
  const row = asObj(raw, "vault review table");
  return {
    id: reqStr(row.id, "review table id"),
    vault_id: optStr(row.vault_id) ?? "",
    name: reqStr(row.name, "review table name"),
    template_key: optStr(row.template_key),
    columns: asArr(row.columns, decodeReviewColumn, 40),
    last_run_status: optStr(row.last_run_status) ?? "draft",
    last_run_at: optStr(row.last_run_at),
  };
}

export function decodeVaultDetail(raw: unknown): VaultDetail {
  const row = asObj(raw, "vault detail");
  return {
    vault: decodeVault(row.vault),
    documents: asArr(row.documents, decodeVaultDocument, 300),
    review_tables: asArr(row.review_tables, decodeVaultReviewTable, 100),
  };
}

export function decodeVaultCell(raw: unknown): VaultExtractionCell {
  const row = asObj(raw, "vault cell");
  return {
    id: reqStr(row.id, "vault cell id"),
    review_table_id: optStr(row.review_table_id) ?? "",
    vault_document_id: reqStr(row.vault_document_id, "vault cell document id"),
    column_key: reqStr(row.column_key, "vault cell column key"),
    extracted_value: optStr(row.extracted_value),
    verbatim_quote: optStr(row.verbatim_quote),
    page_number: optNum(row.page_number),
    section_heading: optStr(row.section_heading),
    confidence: asNum(row.confidence, 0),
    risk_level: optStr(row.risk_level),
    review_status: optStr(row.review_status) ?? "pending",
    reviewer_note: optStr(row.reviewer_note),
  };
}

export function decodeVaultMatrix(raw: unknown): VaultReviewTableMatrix {
  const row = asObj(raw, "vault review matrix");
  const stats = optObj(row.summary_stats) ?? {};
  return {
    table: decodeVaultReviewTable(row.table),
    documents: asArr(row.documents, decodeVaultDocument, 300),
    cells: asArr(row.cells, decodeVaultCell, 2000),
    summary_stats: {
      total_cells: asNum(stats.total_cells, 0),
      populated_cells: asNum(stats.populated_cells, 0),
      approved_cells: asNum(stats.approved_cells, 0),
      flagged_cells: asNum(stats.flagged_cells, 0),
      pending_cells: asNum(stats.pending_cells, 0),
      high_risk_cells: asNum(stats.high_risk_cells, 0),
      total_char_indexed: asNum(stats.total_char_indexed, 0),
    },
  };
}

export function decodeVaultAsk(raw: unknown): VaultAskAnswer {
  const row = asObj(raw, "vault ask");
  return {
    vault_id: optStr(row.vault_id) ?? "",
    question: rawStr(row.question),
    answer: reqStr(row.answer, "vault answer"),
    citations: asArr(
      row.citations,
      (c) => {
        const cr = asObj(c, "vault citation");
        return {
          document_id: optStr(cr.document_id) ?? "",
          filename: optStr(cr.filename) ?? "Document",
          folder_path: optStr(cr.folder_path) ?? "/",
          page_number: asNum(cr.page_number, 1),
          section_heading: optStr(cr.section_heading),
          citation_tag: optStr(cr.citation_tag) ?? "Source",
          verbatim_quote: rawStr(cr.verbatim_quote),
          relevance_score: asNum(cr.relevance_score, 0),
        };
      },
      50,
    ),
    searched_document_count: asNum(row.searched_document_count, 0),
    total_chars_scanned: asNum(row.total_chars_scanned, 0),
  };
}

// ---------------------------------------------------------------------------
// 2. Firm Knowledge, Clause Bank, Precedents & Market Standards
// ---------------------------------------------------------------------------

export type FirmClause = {
  id: string;
  title: string;
  clause_category: string;
  contract_type_key: string | null;
  party_stance: string;
  tier: string;
  jurisdiction: string;
  clause_text: string;
  practice_note: string | null;
  negotiation_rationale: string | null;
  usage_count: number;
  is_approved: boolean;
  updated_at: string | null;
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
};

export type InstantiatePrecedentResult = {
  draft_id: string;
  version_id: string;
  matter_id: string;
  title: string;
  precedent_key: string;
  section_count: number;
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

export type MarketStandards = {
  contract_type_key: string;
  as_of_date: string;
  firm_clause_sample_count: number;
  vault_cell_sample_count: number;
  numeric_benchmarks: MarketMetricPercentile[];
  categorical_benchmarks: CategoricalBenchmark[];
};

export function decodeFirmClause(raw: unknown): FirmClause {
  const row = asObj(raw, "firm clause");
  return {
    id: reqStr(row.id, "clause id"),
    title: reqStr(row.title, "clause title"),
    clause_category: optStr(row.clause_category) ?? "general",
    contract_type_key: optStr(row.contract_type_key),
    party_stance: optStr(row.party_stance) ?? "neutral",
    tier: optStr(row.tier) ?? "preferred",
    jurisdiction: optStr(row.jurisdiction) ?? "India",
    clause_text: reqStr(row.clause_text, "clause text"),
    practice_note: optStr(row.practice_note),
    negotiation_rationale: optStr(row.negotiation_rationale),
    usage_count: asNum(row.usage_count, 0),
    is_approved: asBool(row.is_approved, true),
    updated_at: optStr(row.updated_at),
  };
}

export function decodePrecedentSummary(raw: unknown): CorporatePrecedentSummary {
  const row = asObj(raw, "precedent");
  return {
    precedent_key: reqStr(row.precedent_key, "precedent key"),
    title: reqStr(row.title, "precedent title"),
    short_code: optStr(row.short_code) ?? "PREC",
    practice_group: optStr(row.practice_group) ?? "corporate",
    contract_type_key: optStr(row.contract_type_key) ?? "general",
    default_party_stance: optStr(row.default_party_stance) ?? "neutral",
    governing_statutes: asStrArr(row.governing_statutes, 30),
    stamp_duty_summary: rawStr(row.stamp_duty_summary),
    section_count: asNum(row.section_count, 0),
    summary: rawStr(row.summary),
  };
}

export function decodePrecedentDetail(raw: unknown): CorporatePrecedentDetail {
  const row = asObj(raw, "precedent detail");
  const base = decodePrecedentSummary(row);
  return {
    ...base,
    attorney_practice_notes: asStrArr(row.attorney_practice_notes, 30),
    statutory_checklist: asArr(
      row.statutory_checklist,
      (item) => {
        const ir = asObj(item, "statutory checklist");
        return {
          statute_or_regulator: optStr(ir.statute_or_regulator) ?? "Statute",
          requirement: rawStr(ir.requirement),
          mandatory: asBool(ir.mandatory, true),
        };
      },
      40,
    ),
    sections: asArr(
      row.sections,
      (sec) => {
        const sr = asObj(sec, "precedent section");
        return {
          section_number: optStr(sr.section_number) ?? "",
          heading: optStr(sr.heading) ?? "Section",
          body: rawStr(sr.body),
          practice_note: rawStr(sr.practice_note),
        };
      },
      80,
    ),
  };
}

export function decodeInstantiatePrecedent(
  raw: unknown,
): InstantiatePrecedentResult {
  const row = asObj(raw, "instantiate precedent");
  return {
    draft_id: reqStr(row.draft_id, "draft id"),
    version_id: optStr(row.version_id) ?? "",
    matter_id: reqStr(row.matter_id, "matter id"),
    title: reqStr(row.title, "draft title"),
    precedent_key: optStr(row.precedent_key) ?? "",
    section_count: asNum(row.section_count, 0),
  };
}

export function decodeMarketStandards(raw: unknown): MarketStandards {
  const row = asObj(raw, "market standards");
  return {
    contract_type_key: optStr(row.contract_type_key) ?? "msa",
    as_of_date: optStr(row.as_of_date) ?? "",
    firm_clause_sample_count: asNum(row.firm_clause_sample_count, 0),
    vault_cell_sample_count: asNum(row.vault_cell_sample_count, 0),
    numeric_benchmarks: asArr(
      row.numeric_benchmarks,
      (b) => {
        const br = asObj(b, "numeric benchmark");
        return {
          metric_key: reqStr(br.metric_key, "metric key"),
          metric_label: reqStr(br.metric_label, "metric label"),
          unit: rawStr(br.unit),
          p25: asNum(br.p25, 0),
          p50_median: asNum(br.p50_median, 0),
          p75: asNum(br.p75, 0),
          p90: asNum(br.p90, 0),
          sample_size: asNum(br.sample_size, 0),
          firm_average: optNum(br.firm_average),
          market_standard_band: rawStr(br.market_standard_band),
          off_market_threshold: rawStr(br.off_market_threshold),
          rating_guidance: rawStr(br.rating_guidance),
        };
      },
      40,
    ),
    categorical_benchmarks: asArr(
      row.categorical_benchmarks,
      (c) => {
        const cr = asObj(c, "categorical benchmark");
        return {
          metric_key: reqStr(cr.metric_key, "categorical metric key"),
          metric_label: reqStr(cr.metric_label, "categorical metric label"),
          sample_size: asNum(cr.sample_size, 0),
          distribution: asArr(
            cr.distribution,
            (d) => {
              const dr = asObj(d, "distribution entry");
              return {
                label: optStr(dr.label) ?? "Option",
                percentage: asNum(dr.percentage, 0),
                is_market_standard: asBool(dr.is_market_standard, false),
              };
            },
            20,
          ),
        };
      },
      40,
    ),
  };
}

// ---------------------------------------------------------------------------
// 3. Point-in-Time Statutes & Regulatory Circulars
// ---------------------------------------------------------------------------

export type StatuteVersion = {
  id: string;
  section_number: string;
  version_label: string;
  effective_from: string;
  effective_to: string | null;
  amending_act_title: string | null;
  gazette_notification_ref: string | null;
  section_text: string;
  change_summary: string | null;
  is_current: boolean;
};

export type RedlineToken = {
  op: "unchanged" | "added" | "removed" | string;
  text: string;
};

export type RedlineDiff = {
  tokens: RedlineToken[];
  added_word_count: number;
  removed_word_count: number;
  unchanged_word_count: number;
  similarity_ratio: number;
};

export type StatuteOption = {
  statute_id: string;
  short_name: string;
  long_name: string;
};

export type StatutePointInTime = {
  statute_id: string;
  statute_short_name: string;
  statute_long_name: string;
  section_number: string;
  as_of_date: string;
  compare_to_date: string | null;
  resolution_status: string;
  active_version: StatuteVersion | null;
  compared_version: StatuteVersion | null;
  redline: RedlineDiff | null;
  timeline: StatuteVersion[];
  available_sections: string[];
  available_statutes: StatuteOption[];
};

export type RegulatoryCircular = {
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
  source_url: string | null;
};

export type CircularSupersessionChain = {
  focus_circular: RegulatoryCircular;
  ancestors: RegulatoryCircular[];
  successors: RegulatoryCircular[];
  currently_in_force: RegulatoryCircular | null;
  chain: RegulatoryCircular[];
};

function decodeStatuteVersion(raw: unknown): StatuteVersion {
  const row = asObj(raw, "statute version");
  return {
    id: reqStr(row.id, "statute version id"),
    section_number: optStr(row.section_number) ?? "",
    version_label: optStr(row.version_label) ?? "Version",
    effective_from: optStr(row.effective_from) ?? "",
    effective_to: optStr(row.effective_to),
    amending_act_title: optStr(row.amending_act_title),
    gazette_notification_ref: optStr(row.gazette_notification_ref),
    section_text: rawStr(row.section_text),
    change_summary: optStr(row.change_summary),
    is_current: asBool(row.is_current, false),
  };
}

export function decodeStatutePointInTime(raw: unknown): StatutePointInTime {
  const row = asObj(raw, "statute point in time");
  const red = optObj(row.redline);
  return {
    statute_id: reqStr(row.statute_id, "statute id"),
    statute_short_name: optStr(row.statute_short_name) ?? reqStr(row.statute_id, "statute id"),
    statute_long_name: optStr(row.statute_long_name) ?? "",
    section_number: optStr(row.section_number) ?? "",
    as_of_date: optStr(row.as_of_date) ?? "",
    compare_to_date: optStr(row.compare_to_date),
    resolution_status: optStr(row.resolution_status) ?? "in_force_on_date",
    active_version: row.active_version ? decodeStatuteVersion(row.active_version) : null,
    compared_version: row.compared_version ? decodeStatuteVersion(row.compared_version) : null,
    redline: red
      ? {
          tokens: asArr(
            red.tokens,
            (t) => {
              const tr = asObj(t, "redline token");
              return {
                op: optStr(tr.op) ?? "unchanged",
                text: rawStr(tr.text),
              };
            },
            1500,
          ),
          added_word_count: asNum(red.added_word_count, 0),
          removed_word_count: asNum(red.removed_word_count, 0),
          unchanged_word_count: asNum(red.unchanged_word_count, 0),
          similarity_ratio: asNum(red.similarity_ratio, 0),
        }
      : null,
    timeline: asArr(row.timeline, decodeStatuteVersion, 50),
    available_sections: asStrArr(row.available_sections, 100),
    available_statutes: asArr(
      row.available_statutes,
      (s) => {
        const sr = asObj(s, "statute option");
        return {
          statute_id: reqStr(sr.statute_id, "option statute id"),
          short_name: optStr(sr.short_name) ?? reqStr(sr.statute_id, "option statute id"),
          long_name: optStr(sr.long_name) ?? "",
        };
      },
      100,
    ),
  };
}

export function decodeRegulatoryCircular(raw: unknown): RegulatoryCircular {
  const row = asObj(raw, "regulatory circular");
  return {
    id: reqStr(row.id, "circular id"),
    regulator_code: optStr(row.regulator_code) ?? "REG",
    circular_number: optStr(row.circular_number) ?? "",
    title: reqStr(row.title, "circular title"),
    document_kind: optStr(row.document_kind) ?? "regulatory_circular",
    issue_date: optStr(row.issue_date) ?? "",
    effective_from: optStr(row.effective_from),
    legal_status: optStr(row.legal_status) ?? "in_force",
    superseded_by_ref: optStr(row.superseded_by_ref),
    supersedes_refs: asStrArr(row.supersedes_refs, 20),
    related_statute_codes: asStrArr(row.related_statute_codes, 20),
    summary: rawStr(row.summary),
    body_text: rawStr(row.body_text),
    source_url: optStr(row.source_url),
  };
}

export function decodeCircularChain(raw: unknown): CircularSupersessionChain {
  const row = asObj(raw, "circular supersession chain");
  return {
    focus_circular: decodeRegulatoryCircular(row.focus_circular),
    ancestors: asArr(row.ancestors, decodeRegulatoryCircular, 30),
    successors: asArr(row.successors, decodeRegulatoryCircular, 30),
    currently_in_force: row.currently_in_force
      ? decodeRegulatoryCircular(row.currently_in_force)
      : null,
    chain: asArr(row.chain, decodeRegulatoryCircular, 50),
  };
}

// ---------------------------------------------------------------------------
// 4. Litigation Analytics & Tribunals
// ---------------------------------------------------------------------------

export type JudgeProfile = {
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
  top_cited_authorities: Array<{
    citation_text: string;
    title: string;
    cite_count: number;
  }>;
  doctrinal_quotes: Array<{
    doctrine_tag: string;
    quote_text: string;
    pinpoint_label: string;
    case_title: string;
  }>;
  motion_breakdown: Record<string, number>;
  sample_source: string;
};

export type CounselProfile = {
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
  bench_familiarity: Array<{ judge_name: string; appearances: number }>;
  top_motion_vehicles: string[];
  sample_source: string;
};

export type MotionAnalytics = {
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

export type TribunalForum = {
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

export type TribunalOrderParse = {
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

export function decodeJudgeProfile(raw: unknown): JudgeProfile {
  const row = asObj(raw, "judge profile");
  return {
    judge_name: reqStr(row.judge_name, "judge name"),
    court_name: optStr(row.court_name) ?? "Court",
    total_decisions: asNum(row.total_decisions, 0),
    authored_count: asNum(row.authored_count, 0),
    concurring_count: asNum(row.concurring_count, 0),
    dissenting_count: asNum(row.dissenting_count, 0),
    dissent_rate: asNum(row.dissent_rate, 0),
    grant_count: asNum(row.grant_count, 0),
    grant_rate: asNum(row.grant_rate, 0),
    wilson_ci_lower: asNum(row.wilson_ci_lower, 0),
    wilson_ci_upper: asNum(row.wilson_ci_upper, 0),
    top_cited_authorities: asArr(
      row.top_cited_authorities,
      (a) => {
        const ar = asObj(a, "cited authority");
        return {
          citation_text: optStr(ar.citation_text) ?? "",
          title: optStr(ar.title) ?? "Authority",
          cite_count: asNum(ar.cite_count, 0),
        };
      },
      15,
    ),
    doctrinal_quotes: asArr(
      row.doctrinal_quotes,
      (q) => {
        const qr = asObj(q, "doctrinal quote");
        return {
          doctrine_tag: optStr(qr.doctrine_tag) ?? "Doctrine",
          quote_text: rawStr(qr.quote_text),
          pinpoint_label: optStr(qr.pinpoint_label) ?? "",
          case_title: optStr(qr.case_title) ?? "",
        };
      },
      10,
    ),
    motion_breakdown: asNumMap(row.motion_breakdown),
    sample_source: optStr(row.sample_source) ?? "corpus_baseline",
  };
}

export function decodeCounselProfile(raw: unknown): CounselProfile {
  const row = asObj(raw, "counsel profile");
  return {
    entity_key: optStr(row.entity_key) ?? reqStr(row.display_name, "counsel name"),
    display_name: reqStr(row.display_name, "counsel display name"),
    designation: optStr(row.designation) ?? "advocate",
    total_appearances: asNum(row.total_appearances, 0),
    petitioner_appearances: asNum(row.petitioner_appearances, 0),
    respondent_appearances: asNum(row.respondent_appearances, 0),
    petitioner_share: asNum(row.petitioner_share, 0),
    respondent_share: asNum(row.respondent_share, 0),
    win_count: asNum(row.win_count, 0),
    grant_rate: asNum(row.grant_rate, 0),
    wilson_ci_lower: asNum(row.wilson_ci_lower, 0),
    wilson_ci_upper: asNum(row.wilson_ci_upper, 0),
    appearances_by_forum: asNumMap(row.appearances_by_forum),
    bench_familiarity: asArr(
      row.bench_familiarity,
      (b) => {
        const br = asObj(b, "bench familiarity");
        return {
          judge_name: optStr(br.judge_name) ?? "Judge",
          appearances: asNum(br.appearances, 0),
        };
      },
      15,
    ),
    top_motion_vehicles: asStrArr(row.top_motion_vehicles, 15),
    sample_source: optStr(row.sample_source) ?? "corpus_baseline",
  };
}

export function decodeMotionAnalytics(raw: unknown): MotionAnalytics {
  const row = asObj(raw, "motion analytics");
  return {
    motion_code: reqStr(row.motion_code, "motion code"),
    motion_label: reqStr(row.motion_label, "motion label"),
    court_scope: optStr(row.court_scope) ?? "All Courts",
    total_decided: asNum(row.total_decided, 0),
    granted_count: asNum(row.granted_count, 0),
    partial_grant_count: asNum(row.partial_grant_count, 0),
    dismissed_count: asNum(row.dismissed_count, 0),
    grant_rate: asNum(row.grant_rate, 0),
    partial_grant_rate: asNum(row.partial_grant_rate, 0),
    dismissal_rate: asNum(row.dismissal_rate, 0),
    wilson_ci_lower: asNum(row.wilson_ci_lower, 0),
    wilson_ci_upper: asNum(row.wilson_ci_upper, 0),
    duration_sample_size: asNum(row.duration_sample_size, 0),
    p25_days: optNum(row.p25_days),
    p50_median_days: optNum(row.p50_median_days),
    p75_days: optNum(row.p75_days),
    p90_days: optNum(row.p90_days),
    sample_source: optStr(row.sample_source) ?? "corpus_baseline",
  };
}

export function decodeTribunalForum(raw: unknown): TribunalForum {
  const row = asObj(raw, "tribunal forum");
  return {
    code: reqStr(row.code, "tribunal code"),
    full_name: reqStr(row.full_name, "tribunal name"),
    short_label: optStr(row.short_label) ?? reqStr(row.code, "tribunal code"),
    parent_statute: rawStr(row.parent_statute),
    appellate_forum: rawStr(row.appellate_forum),
    member_composition: rawStr(row.member_composition),
    principal_seat: rawStr(row.principal_seat),
    benches: asStrArr(row.benches, 40),
    docket_prefixes: asStrArr(row.docket_prefixes, 30),
    practice_domain: optStr(row.practice_domain) ?? "general",
  };
}

export function decodeTribunalOrderParse(raw: unknown): TribunalOrderParse {
  const row = asObj(raw, "tribunal order parse");
  return {
    tribunal_code: optStr(row.tribunal_code) ?? "UNKNOWN",
    tribunal_name: optStr(row.tribunal_name) ?? "Tribunal",
    bench_location: optStr(row.bench_location),
    docket_number: optStr(row.docket_number),
    coram_judicial_members: asStrArr(row.coram_judicial_members, 15),
    coram_technical_members: asStrArr(row.coram_technical_members, 15),
    statutory_provisions: asStrArr(row.statutory_provisions, 30),
    disposition_code: optStr(row.disposition_code) ?? "disposed",
    operative_summary: rawStr(row.operative_summary),
  };
}

// ---------------------------------------------------------------------------
// Unified Repository Factory
// ---------------------------------------------------------------------------

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBytesBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    out += i + 1 < len ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : "=";
    out += i + 2 < len ? BASE64_ALPHABET[triple & 0x3f] : "=";
  }
  return out;
}

export type VaultUploadSkippedItem = {
  filename: string;
  folder_path: string;
  reason: string;
  existing_document_id: string | null;
};

export type VaultUploadResult = {
  vault_id: string;
  uploaded: VaultDocument[];
  deduplicated_skipped: VaultUploadSkippedItem[];
  rejected: VaultUploadSkippedItem[];
  total_vault_documents: number;
};

export function decodeVaultUploadResult(raw: unknown): VaultUploadResult {
  const row = asObj(raw, "vault upload response");
  const decodeSkipped = (item: unknown): VaultUploadSkippedItem => {
    const sr = asObj(item, "vault skipped item");
    return {
      filename: rawStr(sr.filename, "document"),
      folder_path: optStr(sr.folder_path) ?? "/",
      reason: rawStr(sr.reason),
      existing_document_id: optStr(sr.existing_document_id),
    };
  };
  const uploaded = asArr(row.uploaded, decodeVaultDocument, 200);
  return {
    vault_id: optStr(row.vault_id) ?? "",
    uploaded,
    deduplicated_skipped: asArr(row.deduplicated_skipped, decodeSkipped, 200),
    rejected: asArr(row.rejected, decodeSkipped, 200),
    total_vault_documents: asNum(row.total_vault_documents, uploaded.length),
  };
}

export type PlaybookPartyStance =
  | "buyer"
  | "seller"
  | "customer"
  | "vendor"
  | "landlord"
  | "tenant"
  | "licensor"
  | "licensee"
  | "neutral";

export type PlaybookDeviationFinding = {
  finding_id: string;
  rule_name: string;
  clause_category: string;
  severity: string;
  party_stance: string;
  status: string;
  section_heading: string | null;
  original_excerpt: string;
  proposed_rewrite: string;
  negotiation_rationale: string;
  word_diff: Array<{ op: string; text: string }>;
};

export type PlaybookRedlineResult = {
  filename: string;
  party_stance: string;
  contract_type_key: string;
  overall_risk_score: number;
  compliant_count: number;
  deviation_count: number;
  missing_protection_count: number;
  findings: PlaybookDeviationFinding[];
  ooxml_inspection: {
    insertion_count: number;
    deletion_count: number;
    comment_count: number;
  };
  redlined_docx_base64: string;
};

export function decodePlaybookRedline(raw: unknown): PlaybookRedlineResult {
  const row = asObj(raw, "playbook redline");
  const insp = optObj(row.ooxml_inspection) ?? {};
  return {
    filename: optStr(row.filename) ?? "contract.docx",
    party_stance: optStr(row.party_stance) ?? "buyer",
    contract_type_key: optStr(row.contract_type_key) ?? "spa",
    overall_risk_score: asNum(row.overall_risk_score, 0),
    compliant_count: asNum(row.compliant_count, 0),
    deviation_count: asNum(row.deviation_count, 0),
    missing_protection_count: asNum(row.missing_protection_count, 0),
    findings: asArr(
      row.findings,
      (f) => {
        const fr = asObj(f, "playbook finding");
        return {
          finding_id: optStr(fr.finding_id) ?? "finding",
          rule_name: reqStr(fr.rule_name, "finding rule_name"),
          clause_category: optStr(fr.clause_category) ?? "general",
          severity: optStr(fr.severity) ?? "medium",
          party_stance: optStr(fr.party_stance) ?? "buyer",
          status: optStr(fr.status) ?? "deviation",
          section_heading: optStr(fr.section_heading),
          original_excerpt: rawStr(fr.original_excerpt),
          proposed_rewrite: rawStr(fr.proposed_rewrite),
          negotiation_rationale: rawStr(fr.negotiation_rationale),
          word_diff: asArr(
            fr.word_diff,
            (d) => {
              const dr = asObj(d, "word diff token");
              return { op: optStr(dr.op) ?? "equal", text: rawStr(dr.text) };
            },
            400,
          ),
        };
      },
      150,
    ),
    ooxml_inspection: {
      insertion_count: asNum(insp.insertion_count, 0),
      deletion_count: asNum(insp.deletion_count, 0),
      comment_count: asNum(insp.comment_count, 0),
    },
    redlined_docx_base64: rawStr(row.redlined_docx_base64),
  };
}

export type DocxImportToDraftResult = {
  draft_id: string;
  version_id: string;
  matter_id: string;
  title: string;
  paragraph_count: number;
  heading_count: number;
  table_count: number;
  defined_terms: string[];
  markdown_body: string;
};

export function decodeDocxImportToDraft(raw: unknown): DocxImportToDraftResult {
  const row = asObj(raw, "docx import to draft");
  return {
    draft_id: reqStr(row.draft_id, "draft id"),
    version_id: optStr(row.version_id) ?? "",
    matter_id: reqStr(row.matter_id, "matter id"),
    title: reqStr(row.title, "draft title"),
    paragraph_count: asNum(row.paragraph_count, 0),
    heading_count: asNum(row.heading_count, 0),
    table_count: asNum(row.table_count, 0),
    defined_terms: asStrArr(row.defined_terms, 100),
    markdown_body: rawStr(row.markdown_body),
  };
}

export function createLegalIntelVaultsRepository(request: AuthorizedRequest) {
  const get = (path: string, signal?: AbortSignal) =>
    request<unknown>(path, { signal });

  return {
    // Vaults & Review Tables
    listVaultTemplates: async (signal?: AbortSignal) => {
      const row = asObj(await get("/api/vaults/templates", signal), "vault templates");
      return asArr(row.templates, decodeReviewTableTemplate, 50);
    },
    listVaults: async (signal?: AbortSignal) => {
      const row = asObj(await get("/api/vaults/", signal), "vault list");
      return asArr(row.vaults, decodeVault, 200);
    },
    createVault: async (
      payload: {
        name: string;
        practice_type?: string;
        description?: string | null;
        linked_matter_id?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeVault(
        await request<unknown>(
          "/api/vaults/",
          jsonInit(
            "POST",
            {
              name: payload.name.trim(),
              practice_type: payload.practice_type ?? "corporate_ma",
              description: payload.description?.trim() || null,
              linked_matter_id: payload.linked_matter_id?.trim() || null,
            },
            signal,
          ),
        ),
      ),
    deleteVault: async (
      vaultId: string,
      signal?: AbortSignal,
    ): Promise<VaultDeleteResult> => {
      const row = asObj(
        await request<unknown>(`/api/vaults/${encodeURIComponent(vaultId)}`, {
          method: "DELETE",
          signal,
        }),
        "vault delete response",
      );
      return {
        vault_id: optStr(row.vault_id) ?? vaultId,
        vault_name: optStr(row.name) ?? optStr(row.vault_name) ?? "Vault",
        deleted: asBool(row.deleted, true),
        linked_matter_preserved: asBool(row.linked_matter_preserved, true),
        status: optStr(row.status) ?? "archived",
        message: optStr(row.message) ?? "Vault deleted.",
      };
    },
    uploadVaultFiles: async (
      vaultId: string,
      files: ReadonlyArray<{
        name: string;
        mimeType: string;
        bytes: Uint8Array;
      }>,
      folderPath = "/",
      signal?: AbortSignal,
    ): Promise<VaultUploadResult> => {
      if (!files.length) {
        throw new ContractError("vault upload files required");
      }
      const snapshots = files.map((f) => {
        if (!(f.bytes instanceof Uint8Array) || f.bytes.length < 1) {
          throw new ContractError("vault upload bytes");
        }
        return {
          name: multipartFilename(f.name),
          type: f.mimeType || "application/octet-stream",
          data: new Uint8Array(f.bytes),
        };
      });
      const body = new FormData();
      for (const item of snapshots) {
        const part = {
          name: item.name,
          type: item.type,
          bytes: async () => item.data,
        };
        body.append("files", part as unknown as Blob);
      }
      body.append("folder_path", folderPath.trim() || "/");
      try {
        return decodeVaultUploadResult(
          await request<unknown>(
            `/api/vaults/${encodeURIComponent(vaultId)}/upload`,
            {
              method: "POST",
              body,
              signal,
            },
          ),
        );
      } finally {
        for (const item of snapshots) {
          item.data.fill(0);
        }
      }
    },
    vaultDetail: async (vaultId: string, signal?: AbortSignal) =>
      decodeVaultDetail(
        await get(`/api/vaults/${encodeURIComponent(vaultId)}`, signal),
      ),
    vaultDocument: async (vaultId: string, docId: string, signal?: AbortSignal) =>
      decodeVaultDocumentDetail(
        await get(
          `/api/vaults/${encodeURIComponent(vaultId)}/documents/${encodeURIComponent(docId)}`,
          signal,
        ),
      ),
    createReviewTable: async (
      vaultId: string,
      payload: {
        name: string;
        template_key?: string | null;
        auto_run?: boolean;
      },
      signal?: AbortSignal,
    ) =>
      decodeVaultMatrix(
        await request<unknown>(
          `/api/vaults/${encodeURIComponent(vaultId)}/review-tables`,
          { ...jsonInit("POST", payload, signal), timeoutMs: 90_000 },
        ),
      ),
    reviewTableMatrix: async (
      vaultId: string,
      tableId: string,
      signal?: AbortSignal,
    ) =>
      decodeVaultMatrix(
        await get(
          `/api/vaults/${encodeURIComponent(vaultId)}/review-tables/${encodeURIComponent(tableId)}`,
          signal,
        ),
      ),
    runReviewTable: async (
      vaultId: string,
      tableId: string,
      signal?: AbortSignal,
    ) =>
      decodeVaultMatrix(
        await request<unknown>(
          `/api/vaults/${encodeURIComponent(vaultId)}/review-tables/${encodeURIComponent(tableId)}/run`,
          { method: "POST", signal, timeoutMs: 90_000 },
        ),
      ),
    updateCellReview: async (
      vaultId: string,
      cellId: string,
      payload: {
        review_status: CellReviewStatus;
        reviewer_note?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeVaultCell(
        await request<unknown>(
          `/api/vaults/${encodeURIComponent(vaultId)}/cells/${encodeURIComponent(cellId)}`,
          jsonInit("PATCH", payload, signal),
        ),
      ),
    askVault: async (
      vaultId: string,
      question: string,
      signal?: AbortSignal,
    ) =>
      decodeVaultAsk(
        await request<unknown>(
          `/api/vaults/${encodeURIComponent(vaultId)}/ask`,
          { ...jsonInit("POST", { question }, signal), timeoutMs: 90_000 },
        ),
      ),

    // Firm Knowledge, Clause Bank, Precedents, Market Standards & Word Redline
    listClauses: async (
      params?: { tier?: string; q?: string },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        tier: params?.tier && params.tier !== "all" ? params.tier : undefined,
        q: params?.q,
      });
      const row = asObj(
        await get(`/api/knowledge/clauses${qs}`, signal),
        "clause list",
      );
      return {
        total_count: asNum(row.total_count, 0),
        clauses: asArr(row.clauses, decodeFirmClause, 200),
      };
    },
    createClause: async (
      payload: {
        title: string;
        clause_category: string;
        party_stance?: string;
        tier?: string;
        clause_text: string;
        practice_note?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeFirmClause(
        await request<unknown>(
          "/api/knowledge/clauses",
          jsonInit("POST", payload, signal),
        ),
      ),
    listPrecedents: async (
      params?: { practice_group?: string; q?: string },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        practice_group:
          params?.practice_group && params.practice_group !== "all"
            ? params.practice_group
            : undefined,
        q: params?.q,
      });
      const row = asObj(
        await get(`/api/knowledge/precedents${qs}`, signal),
        "precedent list",
      );
      return {
        total_count: asNum(row.total_count, 0),
        precedents: asArr(row.precedents, decodePrecedentSummary, 100),
      };
    },
    precedentDetail: async (precedentKey: string, signal?: AbortSignal) =>
      decodePrecedentDetail(
        await get(
          `/api/knowledge/precedents/${encodeURIComponent(precedentKey)}`,
          signal,
        ),
      ),
    instantiatePrecedent: async (
      precedentKey: string,
      payload: {
        matter_id?: string | null;
        title?: string | null;
        party_a_name?: string | null;
        party_b_name?: string | null;
        governing_city?: string;
      },
      signal?: AbortSignal,
    ) =>
      decodeInstantiatePrecedent(
        await request<unknown>(
          `/api/knowledge/precedents/${encodeURIComponent(precedentKey)}/instantiate`,
          jsonInit(
            "POST",
            {
              title: payload.title ?? null,
              party_a_name: payload.party_a_name ?? null,
              party_b_name: payload.party_b_name ?? null,
              governing_city: payload.governing_city ?? "Mumbai",
              matter_id: payload.matter_id?.trim() || null,
            },
            signal,
          ),
        ),
      ),
    marketStandards: async (contractTypeKey?: string, signal?: AbortSignal) => {
      const qs = buildQuery({ contract_type_key: contractTypeKey });
      return decodeMarketStandards(
        await get(`/api/knowledge/market-standards${qs}`, signal),
      );
    },
    playbookRedline: async (
      payload: {
        contract_text?: string | null;
        docx_base64?: string | null;
        filename?: string;
        party_stance?: PlaybookPartyStance;
        contract_type_key?: string;
        playbook_id?: string | null;
        author_name?: string;
      },
      signal?: AbortSignal,
    ): Promise<PlaybookRedlineResult> =>
      decodePlaybookRedline(
        await request<unknown>("/api/knowledge/ooxml/playbook-redline", {
          ...jsonInit(
            "POST",
            {
              contract_text: payload.contract_text ?? null,
              docx_base64: payload.docx_base64 ?? null,
              filename: payload.filename?.trim() || "contract.docx",
              party_stance: payload.party_stance ?? "buyer",
              contract_type_key: payload.contract_type_key ?? "spa",
              playbook_id: payload.playbook_id?.trim() || null,
              author_name: payload.author_name?.trim() || "CaseOps Legal AI",
            },
            signal,
          ),
          timeoutMs: 90_000,
        }),
      ),
    importDocxToDraft: async (
      payload: {
        docx_base64: string;
        filename?: string;
        title?: string | null;
        matter_id?: string | null;
      },
      signal?: AbortSignal,
    ): Promise<DocxImportToDraftResult> =>
      decodeDocxImportToDraft(
        await request<unknown>("/api/knowledge/ooxml/import-to-draft", {
          ...jsonInit(
            "POST",
            {
              docx_base64: payload.docx_base64,
              filename: payload.filename?.trim() || "imported-agreement.docx",
              title: payload.title?.trim() || null,
              matter_id: payload.matter_id?.trim() || null,
            },
            signal,
          ),
          timeoutMs: 90_000,
        }),
      ),

    // Point-in-Time Statutes & Regulatory Circulars
    statutePointInTime: async (
      params: {
        statuteId: string;
        asOfDate?: string;
        compareToDate?: string;
        sectionNumber?: string;
      },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        as_of_date: params.asOfDate,
        compare_to_date: params.compareToDate,
        section_number: params.sectionNumber,
      });
      return decodeStatutePointInTime(
        await get(
          `/api/research-intel/statutes/${encodeURIComponent(params.statuteId)}/point-in-time${qs}`,
          signal,
        ),
      );
    },
    listCirculars: async (
      params?: {
        regulatorCode?: string;
        query?: string;
        legalStatus?: string;
      },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        regulator_code:
          params?.regulatorCode && params.regulatorCode !== "ALL"
            ? params.regulatorCode
            : undefined,
        query: params?.query,
        legal_status:
          params?.legalStatus && params.legalStatus !== "ALL"
            ? params.legalStatus
            : undefined,
      });
      const row = asObj(
        await get(`/api/research-intel/circulars${qs}`, signal),
        "circular list",
      );
      return {
        total_count: asNum(row.total_count, 0),
        circulars: asArr(row.circulars, decodeRegulatoryCircular, 200),
      };
    },
    circularChain: async (circularId: string, signal?: AbortSignal) =>
      decodeCircularChain(
        await get(
          `/api/research-intel/circulars/${encodeURIComponent(circularId)}/chain`,
          signal,
        ),
      ),

    // Litigation Analytics & Tribunals
    judgeAnalytics: async (
      params?: { judgeName?: string; courtName?: string },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        judge_name: params?.judgeName,
        court_name: params?.courtName,
      });
      const row = asObj(
        await get(`/api/research-intel/analytics/judges${qs}`, signal),
        "judge analytics",
      );
      return {
        total_count: asNum(row.total_count, 0),
        judges: asArr(row.judges, decodeJudgeProfile, 100),
      };
    },
    counselAnalytics: async (
      params?: { query?: string; courtName?: string },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        query: params?.query,
        court_name: params?.courtName,
      });
      const row = asObj(
        await get(`/api/research-intel/analytics/counsel${qs}`, signal),
        "counsel analytics",
      );
      return {
        total_count: asNum(row.total_count, 0),
        counsel_entities: asArr(row.counsel_entities, decodeCounselProfile, 100),
      };
    },
    motionAnalytics: async (
      params?: { courtName?: string; motionCode?: string },
      signal?: AbortSignal,
    ) => {
      const qs = buildQuery({
        court_name: params?.courtName,
        motion_code: params?.motionCode,
      });
      const row = asObj(
        await get(`/api/research-intel/analytics/motions${qs}`, signal),
        "motion analytics",
      );
      return {
        total_count: asNum(row.total_count, 0),
        motions: asArr(row.motions, decodeMotionAnalytics, 100),
      };
    },
    listTribunals: async (signal?: AbortSignal) => {
      const row = asObj(
        await get("/api/research-intel/tribunals", signal),
        "tribunal registry",
      );
      return {
        total_count: asNum(row.total_count, 0),
        tribunals: asArr(row.tribunals, decodeTribunalForum, 100),
      };
    },
    parseTribunalOrder: async (
      payload: { order_text: string; tribunal_hint?: string | null },
      signal?: AbortSignal,
    ) =>
      decodeTribunalOrderParse(
        await request<unknown>(
          "/api/research-intel/tribunals/parse-order",
          jsonInit("POST", payload, signal),
        ),
      ),
  };
}

export type LegalIntelVaultsRepository = ReturnType<
  typeof createLegalIntelVaultsRepository
>;
