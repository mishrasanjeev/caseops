import { apiRequest } from "./client";
import type { components } from "./openapi-types";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { contract, contractsList, type Contract, type ContractsList, outsideCounselWorkspace, type OutsideCounselWorkspace } from "./schemas-contracts";

export type ContractArchiveScope = "active" | "archived" | "all";

export async function listContracts(
  params?: {
    limit?: number;
    cursor?: string | null;
    q?: string;
    include_total?: boolean;
    archive_scope?: ContractArchiveScope;
  },
  options?: EndpointRequestOptions,
): Promise<ContractsList> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.q) qs.set("q", params.q);
  if (params?.include_total) qs.set("include_total", "true");
  if (params?.archive_scope) qs.set("archive_scope", params.archive_scope);
  const path = qs.toString() ? `/api/contracts/?${qs.toString()}` : "/api/contracts/";
  const data = await apiGetRequest<unknown>(path, options);
  return contractsList.parse(data);
}

export async function restoreContract(
  contractId: string,
  body?: { restore_status?: string | null },
): Promise<Contract> {
  const data = await apiRequest<unknown>(
    `/api/contracts/${encodeURIComponent(contractId)}/restore`,
    {
      method: "POST",
      body: body ?? {},
    },
  );
  return contract.parse(data);
}

export async function fetchOutsideCounselWorkspace(options?: EndpointRequestOptions): Promise<OutsideCounselWorkspace> {
  const data = await apiGetRequest<unknown>("/api/outside-counsel/workspace", options);
  return outsideCounselWorkspace.parse(data);
}

// --- Outside counsel mutations (BG-016) ---
// Mirrors the backend's CAPABILITY_ROLES:
//   outside_counsel:manage — create/edit profile, assign, record spend
//   outside_counsel:recommend — fetch recommendations

// Hari-BUG-018/023 (2026-04-22): these MUST match the backend
// StrEnums in apps/api/src/caseops_api/db/models.py exactly. The
// drift map (now closed):
//   panel: prior had on_hold + archived (neither in backend)
//   assignment: prior had declined + completed (neither in backend)
//                 and was missing active + closed (both canonical)
// schemas.test.ts pins these so a future drift fails CI loudly.
export type OutsideCounselPanelStatus =
  | "active"
  | "preferred"
  | "inactive";

export type OutsideCounselAssignmentStatus =
  | "proposed"
  | "approved"
  | "active"
  | "closed";

export type OutsideCounselSpendStatus =
  | "submitted"
  | "approved"
  | "partially_approved"
  | "disputed"
  | "paid";

export async function createOutsideCounselProfile(input: {
  name: string;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
  primaryContactPhone?: string | null;
  firmCity?: string | null;
  jurisdictions?: string[];
  practiceAreas?: string[];
  panelStatus?: OutsideCounselPanelStatus;
  internalNotes?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/outside-counsel/profiles", {
    method: "POST",
    body: {
      name: input.name,
      primary_contact_name: input.primaryContactName ?? null,
      primary_contact_email: input.primaryContactEmail ?? null,
      primary_contact_phone: input.primaryContactPhone ?? null,
      firm_city: input.firmCity ?? null,
      jurisdictions: input.jurisdictions ?? [],
      practice_areas: input.practiceAreas ?? [],
      panel_status: input.panelStatus ?? "active",
      internal_notes: input.internalNotes ?? null,
    },
  });
}

export async function updateOutsideCounselProfile(input: {
  counselId: string;
  patch: {
    name?: string;
    primaryContactName?: string | null;
    primaryContactEmail?: string | null;
    primaryContactPhone?: string | null;
    firmCity?: string | null;
    jurisdictions?: string[] | null;
    practiceAreas?: string[] | null;
    panelStatus?: OutsideCounselPanelStatus;
    internalNotes?: string | null;
  };
}): Promise<unknown> {
  return apiRequest<unknown>(`/api/outside-counsel/profiles/${input.counselId}`, {
    method: "PATCH",
    body: {
      name: input.patch.name,
      primary_contact_name: input.patch.primaryContactName,
      primary_contact_email: input.patch.primaryContactEmail,
      primary_contact_phone: input.patch.primaryContactPhone,
      firm_city: input.patch.firmCity,
      jurisdictions: input.patch.jurisdictions,
      practice_areas: input.patch.practiceAreas,
      panel_status: input.patch.panelStatus,
      internal_notes: input.patch.internalNotes,
    },
  });
}

export async function createOutsideCounselAssignment(input: {
  matterId: string;
  counselId: string;
  roleSummary?: string | null;
  budgetAmountMinor?: number | null;
  currency?: string;
  status?: OutsideCounselAssignmentStatus;
  internalNotes?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/outside-counsel/assignments", {
    method: "POST",
    body: {
      matter_id: input.matterId,
      counsel_id: input.counselId,
      role_summary: input.roleSummary ?? null,
      budget_amount_minor: input.budgetAmountMinor ?? null,
      currency: input.currency ?? "INR",
      status: input.status ?? "approved",
      internal_notes: input.internalNotes ?? null,
    },
  });
}

export async function createOutsideCounselSpendRecord(input: {
  matterId: string;
  counselId: string;
  assignmentId?: string | null;
  invoiceReference?: string | null;
  stageLabel?: string | null;
  description: string;
  currency?: string;
  amountMinor: number;
  approvedAmountMinor?: number | null;
  status?: OutsideCounselSpendStatus;
  billedOn?: string | null;
  dueOn?: string | null;
  paidOn?: string | null;
  notes?: string | null;
}): Promise<unknown> {
  // Backend route is /spend-records (apps/api/.../routes/outside_counsel.py).
  // The prior path /spend was a 404 in production — adjacent-path
  // bug discovered during the BUG-018/023 schema audit on 2026-04-22.
  return apiRequest<unknown>("/api/outside-counsel/spend-records", {
    method: "POST",
    body: {
      matter_id: input.matterId,
      counsel_id: input.counselId,
      assignment_id: input.assignmentId ?? null,
      invoice_reference: input.invoiceReference ?? null,
      stage_label: input.stageLabel ?? null,
      description: input.description,
      currency: input.currency ?? "INR",
      amount_minor: input.amountMinor,
      approved_amount_minor: input.approvedAmountMinor ?? null,
      status: input.status ?? "submitted",
      billed_on: input.billedOn ?? null,
      due_on: input.dueOn ?? null,
      paid_on: input.paidOn ?? null,
      notes: input.notes ?? null,
    },
  });
}

export async function updateOutsideCounselSpendRecord(input: {
  spendRecordId: string;
  patch: {
    assignmentId?: string | null;
    invoiceReference?: string | null;
    stageLabel?: string | null;
    description?: string | null;
    currency?: string | null;
    amountMinor?: number | null;
    approvedAmountMinor?: number | null;
    status?: OutsideCounselSpendStatus | null;
    billedOn?: string | null;
    dueOn?: string | null;
    paidOn?: string | null;
    notes?: string | null;
  };
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/outside-counsel/spend-records/${input.spendRecordId}`,
    {
      method: "PATCH",
      body: {
        assignment_id: input.patch.assignmentId,
        invoice_reference: input.patch.invoiceReference,
        stage_label: input.patch.stageLabel,
        description: input.patch.description,
        currency: input.patch.currency,
        amount_minor: input.patch.amountMinor,
        approved_amount_minor: input.patch.approvedAmountMinor,
        status: input.patch.status,
        billed_on: input.patch.billedOn,
        due_on: input.patch.dueOn,
        paid_on: input.patch.paidOn,
        notes: input.patch.notes,
      },
    },
  );
}

// --- Outside counsel recommendations (BG-016 follow-up) ---
// Backend: POST /api/outside-counsel/recommendations (capability:
// outside_counsel:recommend). Ranks panel counsel by panel status,
// jurisdiction, practice-area fit, and prior spend on the matter's
// peer cases.

export type OutsideCounselRecommendation = {
  counsel_id: string;
  counsel_name: string;
  panel_status: "active" | "preferred" | "inactive";
  score: number;
  total_matters_count: number;
  active_matters_count: number;
  approved_spend_minor: number;
  // Earlier API revisions omitted the currency breakdown during rolling deployment.
  approved_spend_by_currency?: components["schemas"]["OutsideCounselRecommendationRecord"]["approved_spend_by_currency"];
  evidence: string[];
};

export type OutsideCounselRecommendationsResult = {
  matter_id: string;
  matter_title: string;
  matter_code: string;
  generated_at: string;
  results: OutsideCounselRecommendation[];
};

export async function fetchOutsideCounselRecommendations(input: {
  matterId: string;
  limit?: number;
}, options?: { signal?: AbortSignal }): Promise<OutsideCounselRecommendationsResult> {
  const data = await apiRequest<unknown>(
    "/api/outside-counsel/recommendations",
    {
      method: "POST",
      body: { matter_id: input.matterId, limit: input.limit ?? 5 },
      signal: options?.signal,
    },
  );
  return data as OutsideCounselRecommendationsResult;
}

// --- Sprint 5 BG-011: contract intelligence + redline ---

export type ContractIntelligenceSummary = {
  contract_id: string;
  inserted: number;
  removed: number;
  provider: string;
  model: string;
};

export const CONTRACT_TYPE_OPTIONS = [
  { value: "agreement", label: "Agreement" },
  { value: "nda", label: "NDA" },
  { value: "addendum", label: "Addendum" },
  { value: "purchase_order", label: "Purchase order" },
  { value: "master_services_agreement", label: "Master services agreement" },
  { value: "statement_of_work", label: "Statement of work" },
  { value: "lease", label: "Lease" },
  { value: "employment", label: "Employment" },
  { value: "settlement", label: "Settlement" },
  { value: "amendment", label: "Amendment" },
  { value: "other", label: "Other" },
] as const;

export const CONTRACT_ATTACHMENT_ROLE_OPTIONS = [
  { value: "primary_contract", label: "Primary contract" },
  { value: "amendment", label: "Amendment" },
  { value: "addendum", label: "Addendum" },
  { value: "annexure", label: "Annexure" },
  { value: "email_approval", label: "Email approval" },
  { value: "board_resolution", label: "Board resolution" },
  { value: "purchase_order", label: "Purchase order" },
  { value: "statement_of_work", label: "Statement of work" },
  { value: "supporting_document", label: "Supporting document" },
  { value: "other", label: "Other" },
] as const;

export type ContractTypeKey = (typeof CONTRACT_TYPE_OPTIONS)[number]["value"];

export type ContractAttachmentRole =
  (typeof CONTRACT_ATTACHMENT_ROLE_OPTIONS)[number]["value"];

export type ContractReviewStatus = "suggested" | "accepted" | "rejected";

export type ContractLegalReferenceSource = "manual" | "ai_suggested" | "imported";

export type ContractLegalReferenceRecord = {
  id: string;
  company_id: string;
  contract_id: string;
  act_name: string;
  section_label: string | null;
  clause_label: string | null;
  authority_id: string | null;
  statute_id: string | null;
  source: ContractLegalReferenceSource;
  confidence: number | null;
  evidence_attachment_id: string | null;
  evidence_attachment_name: string | null;
  evidence_quote: string | null;
  status: ContractReviewStatus;
  created_by_membership_id: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ContractTermSuggestionRecord = {
  id: string;
  company_id: string;
  contract_id: string;
  source_attachment_id: string | null;
  source_attachment_name: string | null;
  suggested_effective_on: string | null;
  suggested_expires_on: string | null;
  suggested_renewal_on: string | null;
  suggested_duration_months: number | null;
  evidence_json: Record<string, unknown>;
  status: ContractReviewStatus;
  created_by_membership_id: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export async function fetchContractWorkspace(contractId: string, options?: EndpointRequestOptions): Promise<unknown> {
  return apiGetRequest<unknown>(`/api/contracts/${contractId}/workspace`, options);
}

export type ContractObligationRecord =
  components["schemas"]["caseops_api__schemas__contracts__ContractObligationRecord"];

export async function createContractObligation(
  contractId: string,
  body: components["schemas"]["ContractObligationCreateRequest"],
): Promise<ContractObligationRecord> {
  return apiRequest<ContractObligationRecord>(
    `/api/contracts/${encodeURIComponent(contractId)}/obligations`,
    { method: "POST", body },
  );
}

export async function createContract(input: {
  title: string;
  contractCode: string;
  contractType: string;
  contractTypeKey?: ContractTypeKey | null;
  contractTypeNotes?: string | null;
  counterpartyName?: string | null;
  status?: "draft" | "under_review" | "negotiation" | "executed" | "expired" | "terminated";
  effectiveOn?: string | null;
  expiresOn?: string | null;
  renewalOn?: string | null;
  jurisdiction?: string | null;
  currency?: string;
  totalValueMinor?: number | null;
  summary?: string | null;
  matterId?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/contracts/", {
    method: "POST",
    body: {
      title: input.title,
      contract_code: input.contractCode,
      contract_type: input.contractType,
      contract_type_key: input.contractTypeKey ?? null,
      contract_type_notes: input.contractTypeNotes ?? null,
      counterparty_name: input.counterpartyName ?? null,
      status: input.status ?? "draft",
      effective_on: input.effectiveOn ?? null,
      expires_on: input.expiresOn ?? null,
      renewal_on: input.renewalOn ?? null,
      jurisdiction: input.jurisdiction ?? null,
      currency: input.currency ?? "INR",
      total_value_minor: input.totalValueMinor ?? null,
      summary: input.summary ?? null,
      linked_matter_id: input.matterId ?? null,
    },
  });
}

export async function uploadContractAttachment(input: {
  contractId: string;
  file: File;
  attachmentRole?: ContractAttachmentRole | null;
  parentAttachmentId?: string | null;
  documentDate?: string | null;
  notes?: string | null;
}): Promise<unknown> {
  const body = new FormData();
  body.append("file", input.file);
  if (input.attachmentRole) body.append("attachment_role", input.attachmentRole);
  if (input.parentAttachmentId) body.append("parent_attachment_id", input.parentAttachmentId);
  if (input.documentDate) body.append("document_date", input.documentDate);
  if (input.notes) body.append("notes", input.notes);
  return apiRequest<unknown>(`/api/contracts/${input.contractId}/attachments`, {
    method: "POST",
    body,
  });
}

export async function updateContractMetadata(input: {
  contractId: string;
  expected_updated_at: string;
  contract_type?: string;
  contract_type_key?: ContractTypeKey | null;
  contract_type_notes?: string | null;
  effective_on?: string | null;
  expires_on?: string | null;
  renewal_on?: string | null;
  auto_renewal?: boolean;
}): Promise<unknown> {
  const { contractId, ...body } = input;
  return apiRequest<unknown>(`/api/contracts/${contractId}/metadata`, {
    method: "PATCH",
    body,
  });
}

export async function createContractLegalReference(input: {
  contractId: string;
  act_name: string;
  section_label?: string | null;
  clause_label?: string | null;
  source?: ContractLegalReferenceSource;
  confidence?: number | null;
  evidence_attachment_id?: string | null;
  evidence_quote?: string | null;
  status?: ContractReviewStatus | null;
}): Promise<ContractLegalReferenceRecord> {
  const { contractId, ...body } = input;
  return apiRequest<ContractLegalReferenceRecord>(
    `/api/contracts/${contractId}/legal-references`,
    { method: "POST", body },
  );
}

export async function updateContractLegalReference(input: {
  contractId: string;
  referenceId: string;
  status?: ContractReviewStatus;
}): Promise<ContractLegalReferenceRecord> {
  const { contractId, referenceId, ...body } = input;
  return apiRequest<ContractLegalReferenceRecord>(
    `/api/contracts/${contractId}/legal-references/${referenceId}`,
    { method: "PATCH", body },
  );
}

export async function createContractTermSuggestion(input: {
  contractId: string;
  source_attachment_id?: string | null;
  suggested_effective_on?: string | null;
  suggested_expires_on?: string | null;
  suggested_renewal_on?: string | null;
  suggested_duration_months?: number | null;
  evidence_json?: Record<string, unknown>;
}): Promise<ContractTermSuggestionRecord> {
  const { contractId, ...body } = input;
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${contractId}/term-suggestions`,
    { method: "POST", body: { ...body, evidence_json: body.evidence_json ?? {} } },
  );
}

export async function updateContractTermSuggestion(input: {
  contractId: string;
  suggestionId: string;
  expected_updated_at: string;
  suggested_effective_on?: string | null;
  suggested_expires_on?: string | null;
  suggested_renewal_on?: string | null;
  suggested_duration_months?: number | null;
}): Promise<ContractTermSuggestionRecord> {
  const { contractId, suggestionId, ...body } = input;
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${contractId}/term-suggestions/${suggestionId}`,
    { method: "PATCH", body },
  );
}

export async function acceptContractTermSuggestion(input: {
  contractId: string;
  suggestionId: string;
  expected_updated_at: string;
}): Promise<ContractTermSuggestionRecord> {
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${input.contractId}/term-suggestions/${input.suggestionId}/accept`,
    { method: "POST", body: { expected_updated_at: input.expected_updated_at } },
  );
}

export async function rejectContractTermSuggestion(input: {
  contractId: string;
  suggestionId: string;
  expected_updated_at?: string;
}): Promise<ContractTermSuggestionRecord> {
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${input.contractId}/term-suggestions/${input.suggestionId}/reject`,
    { method: "POST", body: { expected_updated_at: input.expected_updated_at } },
  );
}

export async function updateContractAttachmentMetadata(input: {
  contractId: string;
  attachmentId: string;
  attachment_role?: ContractAttachmentRole | null;
  parent_attachment_id?: string | null;
  document_date?: string | null;
  notes?: string | null;
}): Promise<unknown> {
  const { contractId, attachmentId, ...body } = input;
  return apiRequest<unknown>(
    `/api/contracts/${contractId}/attachments/${attachmentId}/metadata`,
    { method: "PATCH", body },
  );
}

export async function extractContractClauses(input: {
  contractId: string;
}): Promise<ContractIntelligenceSummary> {
  return apiRequest<ContractIntelligenceSummary>(
    `/api/ai/contracts/${input.contractId}/clauses/extract`,
    { method: "POST", body: {} },
  );
}

export type PartyClauseCategory =
  | "obligation"
  | "indemnity"
  | "payment"
  | "notice"
  | "termination"
  | "liability_cap"
  | "confidentiality"
  | "dispute_resolution";

export type PartyClauseSourceEvidence = {
  attachment_id: string | null;
  locator: string | null;
  snippet: string;
};

export type PartyClauseItem = {
  category: PartyClauseCategory;
  summary: string;
  assigned_party: "first" | "second" | "both";
  source: PartyClauseSourceEvidence;
};

export type PartyClauseAmbiguousItem = {
  category: PartyClauseCategory;
  summary: string;
  ambiguity_reason: string;
  source: PartyClauseSourceEvidence;
};

export type PartyClauseExtractionResult = {
  contract_id: string;
  represented_party: "first" | "second";
  first_party_name: string;
  second_party_name: string;
  represented_items: PartyClauseItem[];
  counterparty_items: PartyClauseItem[];
  ambiguous_items: PartyClauseAmbiguousItem[];
  dropped_source_unverified_count: number;
  provider: string;
  model: string;
};

// ADP-14: tenant-managed contract playbooks + deterministic compare.
export type TenantPlaybookRecord = {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  contract_type_key: string | null;
  jurisdiction: string | null;
  party_perspective: "first" | "second" | null;
  is_archived: boolean;
  rule_count: number;
  active_rule_count: number;
  created_at: string;
  updated_at: string;
};

export type TenantPlaybookCompareStatus =
  | "matched"
  | "missing"
  | "deviation"
  | "needs_review";

export type TenantPlaybookCompareFinding = {
  rule_id: string;
  rule_name: string;
  clause_type: string;
  severity: "low" | "medium" | "high";
  status: TenantPlaybookCompareStatus;
  expected_position: string;
  fallback_text: string | null;
  rationale: string | null;
  source: {
    clause_id: string;
    clause_type: string;
    snippet: string;
  } | null;
  note: string | null;
};

export type TenantPlaybookCompareResult = {
  contract_id: string;
  playbook_id: string;
  playbook_name: string;
  findings: TenantPlaybookCompareFinding[];
  summary: {
    total_rules: number;
    matched: number;
    missing: number;
    deviation: number;
    needs_review: number;
  };
};

export async function listTenantContractPlaybooks(options?: EndpointRequestOptions): Promise<
  TenantPlaybookRecord[]
> {
  const result = await apiRequest<{ playbooks: TenantPlaybookRecord[] }>(
    "/api/contracts/tenant-playbooks",
    options?.signal ? { method: "GET", signal: options.signal } : { method: "GET" },
  );
  return result.playbooks;
}

export async function compareContractAgainstTenantPlaybook(input: {
  contractId: string;
  playbookId: string;
}): Promise<TenantPlaybookCompareResult> {
  return apiRequest<TenantPlaybookCompareResult>(
    `/api/contracts/${input.contractId}/tenant-playbook-compare`,
    {
      method: "POST",
      body: { playbook_id: input.playbookId },
    },
  );
}

export async function extractContractClausesByParty(input: {
  contractId: string;
  firstPartyName: string;
  secondPartyName: string;
  firstPartyAliases: string[];
  secondPartyAliases: string[];
  representedParty: "first" | "second";
}): Promise<PartyClauseExtractionResult> {
  return apiRequest<PartyClauseExtractionResult>(
    `/api/ai/contracts/${input.contractId}/clauses/extract-by-party`,
    {
      method: "POST",
      body: {
        first_party_name: input.firstPartyName,
        second_party_name: input.secondPartyName,
        first_party_aliases: input.firstPartyAliases,
        second_party_aliases: input.secondPartyAliases,
        represented_party: input.representedParty,
      },
    },
  );
}

export async function extractContractObligations(input: {
  contractId: string;
}): Promise<ContractIntelligenceSummary> {
  return apiRequest<ContractIntelligenceSummary>(
    `/api/ai/contracts/${input.contractId}/obligations/extract`,
    { method: "POST", body: {} },
  );
}

export async function installDefaultPlaybook(input: {
  contractId: string;
}): Promise<{ contract_id: string; installed: number }> {
  return apiRequest(
    `/api/ai/contracts/${input.contractId}/playbook/install-default`,
    { method: "POST", body: {} },
  );
}

export type PlaybookFinding = {
  rule_id: string;
  rule_name: string;
  clause_type: string;
  severity: "low" | "medium" | "high";
  status: "matched" | "missing" | "deviation";
  found_clause_id: string | null;
  summary: string;
};

export async function comparePlaybook(input: {
  contractId: string;
}): Promise<{
  contract_id: string;
  findings: PlaybookFinding[];
  provider: string;
  model: string;
}> {
  return apiRequest(
    `/api/ai/contracts/${input.contractId}/playbook/compare`,
    { method: "POST", body: {} },
  );
}

export type ContractRedlineChange = {
  index: number;
  kind: "insertion" | "deletion" | "move_from" | "move_to" | "formatting";
  author: string | null;
  timestamp: string | null;
  text: string;
  paragraph_index: number;
  context_before: string;
  context_after: string;
};

export async function fetchContractAttachmentRedline(input: {
  contractId: string;
  attachmentId: string;
}, options?: EndpointRequestOptions): Promise<{
  attachment_id: string;
  attachment_name: string;
  paragraph_count: number;
  insertion_count: number;
  deletion_count: number;
  move_count: number;
  uninterpreted_revision_count: number;
  author_counts: Record<string, number>;
  changes: ContractRedlineChange[];
}> {
  return apiGetRequest(
    `/api/contracts/${input.contractId}/attachments/${input.attachmentId}/redline`, options,
  );
}
