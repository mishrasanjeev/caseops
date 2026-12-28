import { apiRequest } from "./client";
import { API_BASE_URL } from "./config";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { draft, type Draft, draftingDataExtractionResponse, type DraftingDataExtractionResponse, draftingDataField, type DraftingDataField, draftList, type DraftList, type DraftType } from "./schemas-drafting";

export async function listDrafts(matterId: string, options?: EndpointRequestOptions): Promise<DraftList> {
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}/drafts`, options);
  return draftList.parse(data);
}

export async function listDraftingData(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<DraftingDataExtractionResponse> {
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}/drafting-data`, options);
  return draftingDataExtractionResponse.parse(data);
}

export async function extractDraftingData(
  matterId: string,
): Promise<DraftingDataExtractionResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/drafting-data/extract`,
    { method: "POST" },
  );
  return draftingDataExtractionResponse.parse(data);
}

export async function reviewDraftingDataField(input: {
  matterId: string;
  fieldId: string;
  action: "confirm" | "override" | "reject";
  overrideValue?: string | null;
}): Promise<DraftingDataField> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafting-data/${input.fieldId}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        override_value: input.overrideValue ?? null,
      },
    },
  );
  return draftingDataField.parse(data);
}

export async function fetchDraft(input: {
  matterId: string;
  draftId: string;
}, options?: EndpointRequestOptions): Promise<Draft> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}`, options,
  );
  return draft.parse(data);
}

export async function createDraft(input: {
  matterId: string;
  title: string;
  draftType: DraftType;
  templateType?: string | null;
  facts?: Record<string, unknown> | null;
  body?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts`,
    {
      method: "POST",
      body: {
        title: input.title,
        draft_type: input.draftType,
        template_type: input.templateType ?? null,
        facts: input.facts ?? null,
        ...(input.body !== undefined ? { body: input.body } : {}),
      },
    },
  );
  return draft.parse(data);
}

export async function generateDraftVersion(input: {
  matterId: string;
  draftId: string;
  focusNote?: string | null;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}/generate`,
    {
      method: "POST",
      body: { focus_note: input.focusNote ?? null, template_key: null },
    },
  );
  return draft.parse(data);
}

export async function saveDraftEdits(input: {
  matterId: string;
  draftId: string;
  body: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}`,
    {
      method: "PATCH",
      body: { body: input.body },
    },
  );
  return draft.parse(data);
}

export async function updateDraftTitle(input: {
  matterId: string;
  draftId: string;
  title: string;
}): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}/title`,
    {
      method: "PATCH",
      body: { title: input.title },
    },
  );
  return draft.parse(data);
}

export 
type Transition = "submit" | "request-changes" | "approve" | "finalize";

async function transitionDraft(
  matterId: string,
  draftId: string,
  action: Transition,
  notes?: string,
  extraBody?: Record<string, unknown>,
): Promise<Draft> {
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/drafts/${draftId}/${action}`,
    {
      method: "POST",
      body: { notes: notes ?? null, ...(extraBody ?? {}) },
    },
  );
  return draft.parse(data);
}

export const submitDraft = (matterId: string, draftId: string, notes?: string) =>
  transitionDraft(matterId, draftId, "submit", notes);

export const requestDraftChanges = (
  matterId: string,
  draftId: string,
  notes?: string,
) => transitionDraft(matterId, draftId, "request-changes", notes);

export const approveDraft = (matterId: string, draftId: string, notes?: string) =>
  transitionDraft(matterId, draftId, "approve", notes);

export const finalizeDraft = (
  matterId: string,
  draftId: string,
  notes?: string,
  options?: { courtRulesReviewed?: boolean },
) =>
  transitionDraft(
    matterId,
    draftId,
    "finalize",
    notes,
    options?.courtRulesReviewed !== undefined
      ? { court_rules_reviewed: options.courtRulesReviewed }
      : undefined,
  );

export function draftDocxUrl(matterId: string, draftId: string): string {
  return `${API_BASE_URL}/api/matters/${matterId}/drafts/${draftId}/export.docx`;
}

// PG-005 Sprint 3 (2026-05-01) — court-format-aware PDF export.
// `courtProfile` is optional; when omitted the API auto-resolves
// from the matter's `court_name`. Unknown keys fail closed server-side.
export function draftPdfUrl(
  matterId: string,
  draftId: string,
  courtProfile?: string,
): string {
  const base = `${API_BASE_URL}/api/matters/${matterId}/drafts/${draftId}/export.pdf`;
  return courtProfile
    ? `${base}?court_profile=${encodeURIComponent(courtProfile)}`
    : base;
}

// PG-005 Sprint 6 (2026-05-01) — draft revision compare. Pure-fn
// diff hunks + citation deltas between two revisions of the same
// draft.
export type DraftDiffLine = {
  kind: "equal" | "insert" | "delete" | "replace";
  prev_line_number: number | null;
  next_line_number: number | null;
  text: string;
};

export type DraftDiffHunk = {
  prev_start: number;
  prev_length: number;
  next_start: number;
  next_length: number;
  lines: DraftDiffLine[];
};

export type DraftCompareResponse = {
  draft_id: string;
  prev_revision: number;
  next_revision: number;
  prev_version_id: string;
  next_version_id: string;
  hunks: DraftDiffHunk[];
  citations_added: string[];
  citations_removed: string[];
  citations_kept: string[];
  lines_added: number;
  lines_removed: number;
  summary: string;
};

export async function compareDraftRevisions(input: {
  matterId: string;
  draftId: string;
  prevRevision: number;
  nextRevision: number;
  contextLines?: number;
}, options?: EndpointRequestOptions): Promise<DraftCompareResponse> {
  const params = new URLSearchParams({
    prev_revision: String(input.prevRevision),
    next_revision: String(input.nextRevision),
  });
  if (input.contextLines !== undefined) {
    params.set("context_lines", String(input.contextLines));
  }
  return apiGetRequest<DraftCompareResponse>(
    `/api/matters/${input.matterId}/drafts/${input.draftId}/compare?${params.toString()}`, options,
  );
}

// PG-005 Sprint 8 (2026-05-01) — pre-filing checklist.
export type FilingChecklistItem = {
  id: string;
  label: string;
  description: string;
  category: "document" | "fee" | "procedure" | "service";
  required: boolean;
  auto_satisfied: boolean;
  auto_satisfied_reason: string | null;
};

export type FilingRequiredFieldFinding = {
  key: string;
  label: string;
  description: string;
  required: boolean;
  satisfied: boolean;
  source: string | null;
};

export type FilingChecklistResponse = {
  matter_id: string;
  draft_id: string;
  template_type: DraftTemplateType;
  court_profile_key: string;
  court_display_name: string;
  items: FilingChecklistItem[];
  court_fee_note: string;
  limitation_note: string | null;
  copies_required: number;
  required_field_findings: FilingRequiredFieldFinding[];
  missing_required_field_count: number;
};

export async function fetchFilingChecklist(input: {
  matterId: string;
  draftId: string;
  courtProfile?: string;
}, options?: EndpointRequestOptions): Promise<FilingChecklistResponse> {
  const params = new URLSearchParams();
  if (input.courtProfile) params.set("court_profile", input.courtProfile);
  const qs = params.toString();
  const path = `/api/matters/${input.matterId}/drafts/${input.draftId}/filing-checklist${qs ? `?${qs}` : ""}`;
  return apiGetRequest<FilingChecklistResponse>(path, options);
}

// PG-005 Sprint 4 (2026-05-01) — filing-grade ZIP bundle with
// memorandum + vakalat (auto-resolved) + index + e-stamp placeholder
// + matter exhibits.
export function draftFilingBundleUrl(
  matterId: string,
  draftId: string,
  options?: {
    courtProfile?: string;
    vakalatDraftId?: string;
    attachmentIds?: string[];
  },
): string {
  const base = `${API_BASE_URL}/api/matters/${matterId}/drafts/${draftId}/filing-bundle.zip`;
  const params = new URLSearchParams();
  if (options?.courtProfile) params.set("court_profile", options.courtProfile);
  if (options?.vakalatDraftId) params.set("vakalat_draft_id", options.vakalatDraftId);
  if (options?.attachmentIds && options.attachmentIds.length > 0) {
    params.set("attachment_ids", options.attachmentIds.join(","));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export type CourtFormatProfile = {
  key: string;
  display_name: string;
  category: string;
  page_format: string;
  layout_rules: string[];
  heading_rules: string[];
  body_font_size_pt: number;
  page_number_position: string;
  page_number_format: string;
  margin_left_mm: number;
  margin_right_mm: number;
  margin_top_mm: number;
  margin_bottom_mm: number;
  cause_title_separator: string;
  cause_title_party_case: string;
  cause_title_numbered: boolean;
  required_fields: {
    key: string;
    label: string;
    description: string;
    aliases: string[];
    applies_to_templates: string[];
  }[];
};

export async function listCourtFormatProfiles(options?: EndpointRequestOptions): Promise<CourtFormatProfile[]> {
  const data = await apiGetRequest<{ profiles: CourtFormatProfile[] }>(
    "/api/drafting/court-profiles", options,
  );
  return data.profiles;
}

// --- Sprint R3 — drafting templates (stepper) ---
// Backend: GET /api/drafting/templates, GET /templates/{type},
// GET /templates/{type}/suggestions, POST /drafting/preview.
// Shapes mirror schemas.drafting_templates.DraftTemplateSchema +
// services.drafting_suggestions.TemplateSuggestions +
// services.drafting_preview.DraftPreview.

// Mirrors the backend ``DraftTemplateType`` enum. Kept in sync with
// the canonical ``template_type`` union in ``openapi-types.ts``; if a
// template is added on the backend, both this hand-written union AND
// the regenerated openapi-types must be updated. Round-5 (2026-05-03)
// refresh: Round-1 added 11 SC and escalation templates; the union
// was still listing only 9 of the pre-Round-1 set, so the SC slugs
// were typed as ``never`` outside the generated openapi-types file.
export type DraftTemplateType =
  // Original 20 (pre-Round-1).
  | "bail"
  | "anticipatory_bail"
  | "divorce_petition"
  | "property_dispute_notice"
  | "cheque_bounce_notice"
  | "affidavit"
  | "criminal_complaint"
  | "civil_suit"
  // BAAD-001 (Sprint P5, 2026-04-25). Bench-aware appeal drafting.
  | "appeal_memorandum"
  | "writ_petition"
  | "quashing_petition"
  | "written_statement"
  | "reply_counter_affidavit"
  | "dv_quashing_petition"
  | "arbitration_section_9"
  | "caveat_petition"
  | "vakalatnama"
  | "amendment_of_pleadings"
  | "compromise_petition"
  | "probate_petition"
  // PR #7 / Round-1 (2026-05-03) — SC + escalation drafting templates.
  | "special_leave_petition"
  | "supreme_court_appeal"
  | "review_petition"
  | "curative_petition"
  | "transfer_petition"
  | "contempt_petition"
  | "interim_relief_application"
  | "condonation_of_delay"
  | "exemption_application"
  | "synopsis_list_of_dates"
  | "filing_index_checklist"
  | "conveyancing_deed"
  | "injunction_breach_application"
  | "indigent_person_application"
  | "execution_application"
  | "restitution_conjugal_rights"
  | "judicial_separation_petition"
  | "mutual_consent_divorce"
  | "letters_of_administration"
  | "succession_certificate"
  | "cheque_bounce_complaint"
  | "maintenance_application"
  | "consumer_complaint"
  | "domestic_violence_complaint"
  | "government_suit_notice"
  | "legal_notice_reply";

export type DraftingFieldKind =
  | "string"
  | "text"
  | "date"
  | "number"
  | "boolean"
  | "enum";

export type DraftingFieldSpec = {
  name: string;
  label: string;
  kind: DraftingFieldKind;
  required: boolean;
  placeholder: string | null;
  help_text: string | null;
  example: string | null;
  enum_options: string[] | null;
  step_group: string;
};

export type DraftTemplateSummary = {
  template_type: DraftTemplateType;
  display_name: string;
  summary: string;
  statutory_basis: string[];
  focus: string;
};

export type DraftTemplateSchema = {
  template_type: DraftTemplateType;
  display_name: string;
  summary: string;
  statutory_basis: string[];
  step_groups: string[];
  fields: DraftingFieldSpec[];
  // Pydantic model_json_schema() — we only read `.properties[name].type`
  // to refine enum-vs-string when the FieldSpec kind is ambiguous.
  facts_model_json_schema: Record<string, unknown>;
};

export type FieldSuggestions = {
  field_name: string;
  label: string;
  options: string[];
};

export type TemplateSuggestions = {
  template_type: DraftTemplateType;
  fields: FieldSuggestions[];
};

export type DraftPreview = {
  template_type: DraftTemplateType;
  preview_text: string;
  step_group: string | null;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
};

export async function listDraftingTemplates(options?: EndpointRequestOptions): Promise<DraftTemplateSummary[]> {
  const data = await apiGetRequest<{ templates: DraftTemplateSummary[] }>(
    "/api/drafting/templates", options,
  );
  return data.templates;
}

// Format-to-forum recommender (PRD §16.3, 2026-04-26).
export type TemplateRecommendation = {
  template_type: DraftTemplateType;
  relevance: "primary" | "secondary";
  reason: string;
};

export type TemplateRecommendationsResponse = {
  forum_level: string;
  practice_area: string | null;
  recommendations: TemplateRecommendation[];
};

export async function fetchTemplateRecommendations(args: {
  forum_level: string;
  practice_area?: string | null;
}, options?: EndpointRequestOptions): Promise<TemplateRecommendationsResponse> {
  const params = new URLSearchParams({ forum_level: args.forum_level });
  if (args.practice_area) {
    params.set("practice_area", args.practice_area);
  }
  return apiGetRequest<TemplateRecommendationsResponse>(
    `/api/drafting/templates/recommend?${params.toString()}`, options,
  );
}

export async function fetchDraftingTemplate(
  templateType: string,
  options?: EndpointRequestOptions,
): Promise<DraftTemplateSchema> {
  return apiGetRequest<DraftTemplateSchema>(
    `/api/drafting/templates/${templateType}`, options,
  );
}

export async function fetchDraftingSuggestions(
  templateType: string,
  options?: EndpointRequestOptions,
): Promise<TemplateSuggestions> {
  return apiGetRequest<TemplateSuggestions>(
    `/api/drafting/templates/${templateType}/suggestions`, options,
  );
}

export async function previewDraft(input: {
  template_type: DraftTemplateType;
  facts: Record<string, unknown>;
  step_group?: string | null;
}): Promise<DraftPreview> {
  return apiRequest<DraftPreview>("/api/drafting/preview", {
    method: "POST",
    body: {
      template_type: input.template_type,
      facts: input.facts,
      step_group: input.step_group ?? null,
    },
  });
}
