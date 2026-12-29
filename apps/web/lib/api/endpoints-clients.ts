import { apiDownloadRequest, apiRequest } from "./client";
import type { components } from "./openapi-types";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";

// --------------------------------------------------------------
// Clients module (MOD-TS-009 / Sprint S1)
// --------------------------------------------------------------

export type ClientType = "individual" | "corporate" | "government" | "nonprofit";

export type ClientKycStatus =
  | "not_required"
  | "required"
  | "requested"
  | "submitted"
  | "under_review"
  | "verified"
  | "rejected"
  | "expired";

export type ClientMatterLink = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  role: string | null;
  is_primary: boolean;
  status: string;
};

export type ClientRecord = {
  id: string;
  company_id: string;
  name: string;
  client_type: ClientType;
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  // Strict Ledger #4 (BUG-022): full street address. Hari's bug
  // treated "address" as one field — the model breaks it down so
  // every typed piece round-trips and renders on the detail page.
  address_line_1: string | null;
  address_line_2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  pan: string | null;
  gstin: string | null;
  internal_notes: string | null;
  kyc_status: ClientKycStatus;
  // Phase B M11 slice 3 — KYC audit trail.
  kyc_submitted_at: string | null;
  kyc_verified_at: string | null;
  kyc_verified_by_membership_id: string | null;
  kyc_rejection_reason: string | null;
  kyc_documents: {
    name: string;
    document_type?: string | null;
    status: string;
    note: string | null;
    attachment_id?: string | null;
    expires_on?: string | null;
  }[];
  is_active: boolean;
  active_matters_count: number;
  total_matters_count: number;
  matters: ClientMatterLink[];
  created_at: string;
  updated_at: string;
};

export type ClientListResponse = {
  clients: ClientRecord[];
  next_cursor: string | null;
};

export type ClientCreateInput = {
  name: string;
  client_type: ClientType;
  primary_contact_name?: string | null;
  primary_contact_email?: string | null;
  primary_contact_phone?: string | null;
  address_line_1?: string | null;
  address_line_2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  pan?: string | null;
  gstin?: string | null;
  internal_notes?: string | null;
  kyc_status?: ClientKycStatus;
};

export type ClientUpdateInput = Partial<ClientCreateInput> & {
  is_active?: boolean;
};

export type ClientListParams = {
  q?: string;
  client_type?: string;
  kyc_status?: string;
  limit?: number;
  cursor?: string | null;
  signal?: AbortSignal;
};

export async function listClients(
  options?: ClientListParams,
): Promise<ClientListResponse> {
  const qs = new URLSearchParams();
  if (options?.q) qs.set("q", options.q);
  if (options?.client_type) qs.set("client_type", options.client_type);
  if (options?.kyc_status) qs.set("kyc_status", options.kyc_status);
  if (options?.limit !== undefined) qs.set("limit", String(options.limit));
  if (options?.cursor) qs.set("cursor", options.cursor);
  const path = qs.toString() ? `/api/clients/?${qs.toString()}` : "/api/clients/";
  return options?.signal
    ? apiRequest<ClientListResponse>(path, { signal: options.signal })
    : apiRequest<ClientListResponse>(path);
}

export async function fetchClient(clientId: string, options?: EndpointRequestOptions): Promise<ClientRecord> {
  return apiGetRequest<ClientRecord>(`/api/clients/${clientId}`, options);
}

export async function createClient(
  input: ClientCreateInput,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>("/api/clients/", {
    method: "POST",
    body: input,
  });
}

export async function updateClient(
  clientId: string,
  patch: ClientUpdateInput,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}`, {
    method: "PATCH",
    body: patch,
  });
}

export async function archiveClient(
  clientId: string,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}`, {
    method: "DELETE",
  });
}

// Phase B / BUG-025 — restore an archived client.
export async function unarchiveClient(
  clientId: string,
): Promise<ClientRecord> {
  return apiRequest<ClientRecord>(`/api/clients/${clientId}/unarchive`, {
    method: "POST",
  });
}

export type MatterClientAssignRecord = {
  id: string;
  matter_id: string;
  client_id: string;
  role: string | null;
  is_primary: boolean;
  created_at: string;
  /** Matter.client_name after the write: a primary link copies the client's name. */
  matter_client_name?: string | null;
};

/**
 * Link (or re-link) a client to a Matter.
 *
 * Omitted fields are not sent: the API then keeps an existing link's role
 * and primary flag, and makes a new link primary only when the Matter has
 * no primary client yet. `isPrimary: true` demotes the current primary.
 */
export async function assignClientToMatter(input: {
  matterId: string;
  clientId: string;
  role?: string | null;
  isPrimary?: boolean;
}): Promise<MatterClientAssignRecord> {
  const body: Record<string, unknown> = { client_id: input.clientId };
  if (input.role !== undefined) body.role = input.role;
  if (input.isPrimary !== undefined) body.is_primary = input.isPrimary;
  return apiRequest<MatterClientAssignRecord>(
    `/api/matters/${input.matterId}/clients`,
    { method: "POST", body },
  );
}

export async function unassignClientFromMatter(input: {
  matterId: string;
  clientId: string;
}): Promise<void> {
  await apiRequest<void>(
    `/api/matters/${input.matterId}/clients/${input.clientId}`,
    { method: "DELETE" },
  );
}

export type MatterClientVerificationRecord = {
  client_id: string;
  client_name: string;
  client_type: ClientType;
  /** False once the client is archived; it stays linked but cannot be re-linked. */
  client_is_active: boolean;
  role: string | null;
  is_primary: boolean;
  /** The client record's primary contact, shown on the matter's Clients card. */
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  city: string | null;
  status: ClientKycStatus;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewer_membership_id: string | null;
  rejection_reason: string | null;
  documents: ClientRecord["kyc_documents"];
};

export type MatterClientVerificationListResponse = {
  matter_id: string;
  clients: MatterClientVerificationRecord[];
};

export async function fetchMatterClientVerification(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<MatterClientVerificationListResponse> {
  return apiGetRequest<MatterClientVerificationListResponse>(
    `/api/matters/${matterId}/client-verification`, options,
  );
}

// Phase B M11 slice 3 — KYC lifecycle.
export type KycDocumentInput = {
  name: string;
  document_type?: string | null;
  status?:
    | "required"
    | "requested"
    | "submitted"
    | "received"
    | "verified"
    | "rejected"
    | "expired"
    | "pending";
  note?: string | null;
  attachment_id?: string | null;
  expires_on?: string | null;
};

export async function submitClientKyc(input: {
  clientId: string;
  documents: KycDocumentInput[];
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/clients/${input.clientId}/kyc/submit`,
    { method: "POST", body: { documents: input.documents } },
  );
}

/**
 * Approve a submitted KYC pack. `reviewedDocumentIds` must name every file in
 * the client's current pack; the API refuses an approval of a pack that
 * changed after the reviewer loaded it (BUG-003).
 */
export async function verifyClientKyc(input: {
  clientId: string;
  reviewedDocumentIds: string[];
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/clients/${input.clientId}/kyc/verify`,
    { method: "POST", body: { reviewed_document_ids: input.reviewedDocumentIds } },
  );
}

export async function rejectClientKyc(input: {
  clientId: string;
  reason: string;
  reviewedDocumentIds?: string[];
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/clients/${input.clientId}/kyc/reject`,
    {
      method: "POST",
      body: { reason: input.reason, reviewed_document_ids: input.reviewedDocumentIds ?? [] },
    },
  );
}

// BUG-003 — uploaded KYC files. Types, requirements, accepted extensions and
// the size cap all come from the API so the form offers only what the
// validator accepts.
export type KycDocumentType = components["schemas"]["KycDocumentTypeOption"]["value"];

export type ClientKycDocument = components["schemas"]["ClientKycDocumentRecord"];

export type ClientKycDocumentList = components["schemas"]["ClientKycDocumentListResponse"];

export type KycRequirement = components["schemas"]["KycRequirementRecord"];

export type KycDocumentTypeOption = components["schemas"]["KycDocumentTypeOption"];

function clientKycDocumentsPath(clientId: string): string {
  return `/api/clients/${encodeURIComponent(clientId)}/kyc/documents`;
}

export async function listClientKycDocuments(clientId: string, options?: EndpointRequestOptions): Promise<ClientKycDocumentList> {
  return apiGetRequest<ClientKycDocumentList>(clientKycDocumentsPath(clientId), options);
}

export async function uploadClientKycDocument(input: {
  clientId: string;
  documentType: KycDocumentType;
  label?: string | null;
  file: File;
}): Promise<ClientKycDocument> {
  const body = new FormData();
  body.append("document_type", input.documentType);
  if (input.label && input.label.trim()) body.append("label", input.label.trim());
  body.append("file", input.file);
  return apiRequest<ClientKycDocument>(clientKycDocumentsPath(input.clientId), {
    method: "POST",
    body,
  });
}

export async function removeClientKycDocument(input: {
  clientId: string;
  documentId: string;
}): Promise<void> {
  await apiRequest<void>(
    `${clientKycDocumentsPath(input.clientId)}/${encodeURIComponent(input.documentId)}`,
    { method: "DELETE" },
  );
}

export async function fetchClientKycDocumentBlob(input: {
  clientId: string;
  documentId: string;
  inline?: boolean;
  signal?: AbortSignal;
}): Promise<Blob> {
  const path = `${clientKycDocumentsPath(input.clientId)}/${encodeURIComponent(
    input.documentId,
  )}/download${input.inline ? "?inline=true" : ""}`;
  const { blob } = await apiDownloadRequest(path, { signal: input.signal });
  return blob;
}
