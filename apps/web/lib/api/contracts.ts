import { apiBlobDataRequest, apiRequest } from "./client";
import { ApiError } from "./config";
import type {
  ContractObligationRecord,
  ContractTermSuggestionRecord,
  ContractTypeKey,
} from "./endpoints";

export type EditableContractMetadata = {
  title: string;
  counterparty_name: string | null;
  jurisdiction?: string | null;
  contract_type: string;
  contract_type_key: ContractTypeKey | null;
  contract_type_notes: string | null;
  effective_on: string | null;
  expires_on: string | null;
  renewal_on: string | null;
  auto_renewal: boolean;
  summary: string | null;
  updated_at: string;
};

export function updateContractDetails(
  contractId: string,
  fields: Partial<Omit<EditableContractMetadata, "updated_at">> & { expected_updated_at: string },
) {
  return apiRequest<EditableContractMetadata>(`/api/contracts/${contractId}/metadata`, {
    method: "PATCH", body: fields,
  });
}

/** PATCH /api/contracts/{id}: the fields the /metadata endpoint does not carry. */
export type EditableContractCommercial = {
  status: string;
  currency: string;
  total_value_minor: number | null;
  owner_membership_id: string | null;
  linked_matter_id: string | null;
  updated_at: string;
};

export function updateContractCommercial(
  contractId: string,
  fields: Partial<Omit<EditableContractCommercial, "updated_at">> & { expected_updated_at: string },
) {
  return apiRequest<EditableContractCommercial>(`/api/contracts/${encodeURIComponent(contractId)}`, {
    method: "PATCH", body: fields,
  });
}

export type ContractObligationUpdateInput = {
  title?: string;
  description?: string | null;
  owner_membership_id?: string | null;
  due_on?: string | null;
  status?: ContractObligationRecord["status"];
  priority?: ContractObligationRecord["priority"];
};

export function updateContractObligation(
  contractId: string,
  obligationId: string,
  body: ContractObligationUpdateInput,
) {
  return apiRequest<ContractObligationRecord>(
    `/api/contracts/${encodeURIComponent(contractId)}/obligations/${encodeURIComponent(obligationId)}`,
    { method: "PATCH", body },
  );
}

export type ContractTermSuggestionUpdateInput = {
  contractId: string;
  suggestionId: string;
  expected_updated_at: string;
  source_attachment_id?: string | null;
  suggested_effective_on?: string | null;
  suggested_expires_on?: string | null;
  suggested_renewal_on?: string | null;
  suggested_duration_months?: number | null;
  evidence_json?: Record<string, unknown>;
};

export function updateContractTermSuggestionFull(input: ContractTermSuggestionUpdateInput) {
  const { contractId, suggestionId, ...body } = input;
  return apiRequest<ContractTermSuggestionRecord>(
    `/api/contracts/${encodeURIComponent(contractId)}/term-suggestions/${encodeURIComponent(suggestionId)}`,
    { method: "PATCH", body },
  );
}

export async function replaceContractAttachment(input: {
  contractId: string;
  attachmentId: string;
  file: File;
}): Promise<unknown> {
  const body = new FormData();
  body.append("file", input.file);
  return apiRequest<unknown>(
    `/api/contracts/${encodeURIComponent(input.contractId)}/attachments/${encodeURIComponent(input.attachmentId)}/replace`,
    { method: "POST", body },
  );
}

// ADP-14 tenant playbooks: management endpoints (contracts:manage_rules for
// writes). The compare dropdown's list read stays in endpoints.ts.
export type TenantPlaybookSeverity = "low" | "medium" | "high";

export type TenantPlaybookRule = {
  id: string;
  playbook_id: string;
  rule_name: string;
  clause_type: string;
  expected_position: string;
  fallback_text: string | null;
  rationale: string | null;
  keyword_pattern: string | null;
  severity: TenantPlaybookSeverity;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
};

export type TenantPlaybookSummary = {
  id: string;
  name: string;
  description: string | null;
  contract_type_key?: string | null;
  is_archived: boolean;
  rule_count: number;
  active_rule_count: number;
  updated_at: string;
};

export type TenantPlaybookDetail = TenantPlaybookSummary & { rules: TenantPlaybookRule[] };

export type TenantPlaybookRuleInput = {
  rule_name: string;
  clause_type: string;
  expected_position: string;
  keyword_pattern?: string | null;
  fallback_text?: string | null;
  rationale?: string | null;
  severity: TenantPlaybookSeverity;
};

export type TenantPlaybookRuleUpdateInput = Partial<TenantPlaybookRuleInput> & {
  is_archived?: boolean;
};

export async function listAllTenantPlaybooks(): Promise<TenantPlaybookSummary[]> {
  const result = await apiRequest<{ playbooks: TenantPlaybookSummary[] }>(
    "/api/contracts/tenant-playbooks?include_archived=true",
  );
  return result.playbooks;
}

export function fetchTenantPlaybook(playbookId: string) {
  return apiRequest<TenantPlaybookDetail>(
    `/api/contracts/tenant-playbooks/${encodeURIComponent(playbookId)}`,
  );
}

export function createTenantPlaybook(body: {
  name: string;
  description: string | null;
  contract_type_key?: string | null;
}) {
  return apiRequest<TenantPlaybookDetail>("/api/contracts/tenant-playbooks", { method: "POST", body });
}

export function updateTenantPlaybook(
  playbookId: string,
  body: {
    name?: string;
    description?: string | null;
    contract_type_key?: string | null;
    is_archived?: boolean;
  },
) {
  return apiRequest<TenantPlaybookDetail>(
    `/api/contracts/tenant-playbooks/${encodeURIComponent(playbookId)}`, { method: "PATCH", body },
  );
}

export function createTenantPlaybookRule(playbookId: string, body: TenantPlaybookRuleInput) {
  return apiRequest<TenantPlaybookRule>(
    `/api/contracts/tenant-playbooks/${encodeURIComponent(playbookId)}/rules`, { method: "POST", body },
  );
}

export function updateTenantPlaybookRule(
  playbookId: string,
  ruleId: string,
  body: TenantPlaybookRuleUpdateInput,
) {
  return apiRequest<TenantPlaybookRule>(
    `/api/contracts/tenant-playbooks/${encodeURIComponent(playbookId)}/rules/${encodeURIComponent(ruleId)}`,
    { method: "PATCH", body },
  );
}

export type ContractAttachmentSource = {
  original_filename: string; content_type: string | null; size_bytes: number; sha256_hex: string;
};

export const CONTRACT_PREVIEW_MAX_BYTES = 32 * 1024 * 1024;
export const CONTRACT_ORIGINAL_MAX_BYTES = 50 * 1024 * 1024;
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function sourceMime(source: ContractAttachmentSource): string | null {
  const declared = source.content_type?.split(";", 1)[0].trim().toLowerCase() || null;
  const name = source.original_filename.toLowerCase();
  if (name.endsWith(".pdf")) return !declared || declared === "application/pdf" ? "application/pdf" : null;
  if (name.endsWith(".docx")) return !declared || [DOCX_MIME, "application/octet-stream", "application/zip"].includes(declared) ? DOCX_MIME : null;
  return declared ?? "application/octet-stream";
}

export async function fetchContractAttachmentBlob(
  contractId: string, attachmentId: string, source: ContractAttachmentSource,
  signal?: AbortSignal, preview = false,
) {
  const limit = preview ? CONTRACT_PREVIEW_MAX_BYTES : CONTRACT_ORIGINAL_MAX_BYTES;
  const expectedMime = sourceMime(source);
  if (Number.isSafeInteger(source.size_bytes) && source.size_bytes > limit) {
    throw new ApiError(413, preview
      ? "This document exceeds the private viewer limit; download the original instead."
      : "This document exceeds the admitted original-download limit.", null);
  }
  if (!Number.isSafeInteger(source.size_bytes) || source.size_bytes <= 0
    || expectedMime === null
    || !/^[0-9a-f]{64}$/.test(source.sha256_hex)) {
    throw new ApiError(409, "The attachment source changed. Reload the contract.", null);
  }
  const { blob, headers } = await apiBlobDataRequest(
    `/api/contracts/${contractId}/attachments/${attachmentId}/${preview ? "preview" : "download"}`,
    { signal, maxBytes: source.size_bytes, headers: { Accept: expectedMime } },
  );
  signal?.throwIfAborted();
  const mime = headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  signal?.throwIfAborted();
  if (blob.size !== source.size_bytes || digest !== source.sha256_hex
    || mime !== expectedMime
    || preview && !["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mime ?? "")) {
    throw new ApiError(409, "The attachment source changed. Reload the contract.", null);
  }
  return blob;
}
