/**
 * Dedicated client API helpers for Wave 2 Lane 2D:
 * - Outside Counsel profiles detail & extended workspace totals (BUG-064..068, §9–§10)
 * - External Portal Access multi-task assignment & matter grant revocation (§3, §13)
 * - Outside Counsel Portal tasks, staged multi-file uploads, preview, single-use replace,
 *   and atomic Submit for Review (§4–§6)
 * - Firm-side OC submission review, reassignment, cancellation, and filtering (§7–§8)
 * - Extended Matter Invoice workflow: draft edit (BUG-045), OC issue + PDF email (BUG-067),
 *   reject, void, partial/full payments, and PG-safe revisions (§10–§11).
 */

import { apiDownloadRequest, apiRequest, fetchWithTimeout } from "@/lib/api/client";
import { API_BASE_URL } from "@/lib/api/config";
import type { PortalInviteResult, PortalOcInvoice, PortalOcInvoiceLineItem, PortalUserRole } from "@/lib/api/portal";
import { nameWithExtension, saveBlob } from "@/lib/download";

function extractDownloadName(headers: Headers, fallback: string, contentType: string): string {
  const disposition = headers.get("content-disposition") ?? "";
  const match = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)"?/i.exec(disposition);
  const raw = match ? decodeURIComponent(match[1]) : fallback;
  return nameWithExtension(raw, contentType, fallback);
}

const PORTAL_CSRF_COOKIE = "caseops_portal_csrf";
const PORTAL_CSRF_HEADER = "X-Portal-CSRF-Token";

function readPortalCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${PORTAL_CSRF_COOKIE}=`));
  if (!match) return null;
  return decodeURIComponent(match.slice(PORTAL_CSRF_COOKIE.length + 1));
}

async function portalJsonRequest<T>(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<T> {
  const csrf = readPortalCsrfCookie();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (csrf) headers[PORTAL_CSRF_HEADER] = csrf;
  const resp = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    method,
    credentials: "include",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!resp.ok) {
    let detail = "Portal request failed.";
    try {
      const data = await resp.json();
      if (data?.detail) detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error(detail), {
      name: "ApiError",
      detail,
      status: resp.status,
      data: null,
    });
  }
  if (resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

async function portalMultipartUpload<T>(path: string, form: FormData): Promise<T> {
  const csrf = readPortalCsrfCookie();
  const headers: Record<string, string> = {};
  if (csrf) headers[PORTAL_CSRF_HEADER] = csrf;
  const resp = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers,
    body: form,
  });
  if (!resp.ok) {
    let detail = "Portal upload failed.";
    try {
      const data = await resp.json();
      if (data?.detail) detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error(detail), {
      name: "ApiError",
      detail,
      status: resp.status,
      data: null,
    });
  }
  return (await resp.json()) as T;
}

// ---------- Types ----------

export type OutsideCounselTaskPriority = "normal" | "high" | "urgent";
export type OutsideCounselTaskStatus =
  | "pending"
  | "in_progress"
  | "submitted_for_review"
  | "changes_requested"
  | "completed"
  | "cancelled"
  | "reassigned";

export type OutsideCounselTaskReferenceDoc = {
  id: string;
  matter_attachment_id: string;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
};

export type OutsideCounselTaskFile = {
  id: string;
  task_id: string;
  portal_user_id: string | null;
  submission_version: number;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
  sha256_hex: string;
  stage_status: "staged" | "replaced" | "submitted" | "superseded";
  replace_count: number;
  can_replace: boolean;
  replaced_from_file_id: string | null;
  replaced_at: string | null;
  submitted_at: string | null;
  matter_attachment_id: string | null;
  review_status:
    | "pending_submission"
    | "submitted_for_review"
    | "changes_requested"
    | "approved"
    | "rejected";
  review_comment: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type OutsideCounselTask = {
  id: string;
  company_id: string;
  matter_id: string;
  matter_title: string | null;
  matter_code: string | null;
  assignment_id: string | null;
  outside_counsel_id: string | null;
  counsel_name: string | null;
  portal_user_id: string;
  portal_user_name: string | null;
  portal_user_email: string | null;
  internal_contact_membership_id: string | null;
  internal_contact_name: string | null;
  created_by_membership_id: string | null;
  title: string;
  instructions: string | null;
  expected_deliverables: string[];
  priority: OutsideCounselTaskPriority;
  assigned_on: string;
  due_on: string | null;
  requires_document: boolean;
  status: OutsideCounselTaskStatus;
  is_overdue: boolean;
  counsel_status_label: string;
  firm_status_label: string;
  completion_note: string | null;
  review_comment: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  submitted_at: string | null;
  submission_version: number;
  reassigned_from_portal_user_id: string | null;
  reference_documents: OutsideCounselTaskReferenceDoc[];
  files: OutsideCounselTaskFile[];
  created_at: string;
  updated_at: string;
};

export type OutsideCounselTaskList = {
  tasks: OutsideCounselTask[];
  permissions?: {
    can_upload: boolean;
    can_reply: boolean;
    can_invoice: boolean;
  } | null;
};

export type OutsideCounselSubmission = {
  attachment_id: string;
  matter_id: string;
  matter_title: string | null;
  matter_code: string | null;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
  document_type: string | null;
  document_category: string;
  category_label: string;
  outside_counsel_task_id: string | null;
  task_title: string | null;
  outside_counsel_id: string | null;
  counsel_name: string | null;
  submitted_by_portal_user_id: string | null;
  submitted_by_name: string | null;
  submitted_by_email: string | null;
  submitted_at: string | null;
  review_status: string | null;
  version: number;
  file_versions: OutsideCounselTaskFile[];
};

export type OutsideCounselProfileExtended = {
  id: string;
  company_id: string;
  name: string;
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  firm_city: string | null;
  jurisdictions: string[];
  practice_areas: string[];
  panel_status: "active" | "preferred" | "inactive";
  internal_notes: string | null;
  total_matters_count: number;
  active_matters_count: number;
  total_spend_minor: number;
  approved_spend_minor: number;
  active_tasks_count?: number;
  submitted_tasks_count?: number;
  created_at: string;
  updated_at: string;
};

export type OutsideCounselSummaryExtended = {
  company_id: string;
  currency: string;
  currency_codes: string[];
  currency_count: number;
  multi_currency: boolean;
  total_counsel_count: number;
  profile_count: number;
  active_counsel_count?: number;
  inactive_counsel_count?: number;
  preferred_panel_count: number;
  active_assignment_count: number;
  active_task_count?: number;
  submitted_for_review_count?: number;
  completed_task_count?: number;
  overdue_task_count?: number;
  total_agreed_minor: number;
  total_budget_minor: number;
  total_spend_minor: number;
  pending_claims_minor?: number;
  approved_spend_minor: number;
  total_paid_minor: number;
  total_pending_minor: number;
  outstanding_minor?: number;
  disputed_spend_minor: number;
  pending_invoice_count: number;
  overdue_invoice_count: number;
  collected_invoice_minor: number;
  outstanding_invoice_minor: number;
  profitability_signal_minor: number;
  payment_status_counts: Record<string, number>;
};

export type OutsideCounselDetail = {
  profile: OutsideCounselProfileExtended;
  assignments: Array<{
    id: string;
    matter_id: string;
    matter_title: string;
    matter_code: string;
    role_summary: string | null;
    budget_amount_minor: number | null;
    currency: string;
    status: string;
    created_at: string;
  }>;
  spend_records: Array<{
    id: string;
    matter_id: string;
    matter_title: string;
    matter_code: string;
    description: string;
    currency: string;
    amount_minor: number;
    approved_amount_minor: number;
    paid_amount_minor: number;
    pending_amount_minor: number;
    status: string;
    invoice_reference: string | null;
    due_on: string | null;
    paid_on: string | null;
  }>;
  tasks: OutsideCounselTask[];
  invoices: Array<{
    id: string;
    matter_id: string;
    matter_title: string | null;
    matter_code: string | null;
    invoice_number: string;
    status: string;
    currency: string;
    total_amount_minor: number;
    amount_received_minor: number;
    balance_due_minor: number;
    issued_on: string;
    due_on: string | null;
    is_superseded: boolean;
  }>;
};

export type AdminMatterPortalGrant = {
  id: string;
  portal_user_id: string;
  portal_user_name: string;
  portal_user_email: string;
  role: PortalUserRole;
  matter_id: string;
  matter_title: string;
  matter_code: string | null;
  scope_json: Record<string, unknown> | null;
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  row_version: number;
  active: boolean;
};

export type PortalInviteTaskDraft = {
  title: string;
  instructions?: string | null;
  expected_deliverables?: string[];
  priority: OutsideCounselTaskPriority;
  assigned_on?: string | null;
  due_on?: string | null;
  internal_contact_membership_id?: string | null;
  reference_document_ids?: string[];
  requires_document: boolean;
};

export type MatterInvoicePayment = {
  id: string;
  invoice_id: string;
  matter_id: string;
  amount_minor: number;
  currency: string;
  paid_on: string;
  payment_mode: string;
  payment_reference: string | null;
  notes: string | null;
  recorded_by_membership_id: string | null;
  recorded_by_name: string | null;
  created_at: string;
};

export type InvoiceWorkflowRecord = {
  id: string;
  company_id: string;
  matter_id: string;
  invoice_number: string;
  status: "draft" | "needs_review" | "issued" | "partially_paid" | "paid" | "rejected" | "void";
  currency: string;
  client_name: string | null;
  client_billing_name: string | null;
  client_billing_address: string | null;
  client_gstin: string | null;
  place_of_supply: string | null;
  sac_hsn: string | null;
  firm_legal_name: string | null;
  firm_address: string | null;
  firm_gstin: string | null;
  firm_pan: string | null;
  subtotal_amount_minor: number;
  taxable_value_minor: number;
  cgst_amount_minor: number;
  sgst_amount_minor: number;
  igst_amount_minor: number;
  tax_amount_minor: number;
  tds_deducted_minor: number;
  payment_adjustment_minor: number;
  total_amount_minor: number;
  amount_received_minor: number;
  balance_due_minor: number;
  issued_on: string;
  due_on: string | null;
  notes: string | null;
  submitted_by_portal_user_id: string | null;
  outside_counsel_id: string | null;
  outside_counsel_name: string | null;
  outside_counsel_email: string | null;
  outside_counsel_assignment_id: string | null;
  agreed_fee_minor: number | null;
  supersedes_invoice_id: string | null;
  superseded_by_invoice_id: string | null;
  is_superseded: boolean;
  rejection_reason: string | null;
  linked_task_ids: string[];
  linked_tasks: Array<{ id: string; title: string; status: string }>;
  line_items: Array<{
    id: string;
    invoice_id: string;
    time_entry_id: string | null;
    description: string;
    category: string | null;
    sac_hsn: string | null;
    duration_minutes: number | null;
    unit_rate_amount_minor: number | null;
    line_total_amount_minor: number;
    created_at: string;
  }>;
  payments: MatterInvoicePayment[];
  email_delivery?: {
    attempted: boolean;
    delivered: boolean;
    recipient_email: string | null;
    error: string | null;
  } | null;
  created_at: string;
  updated_at: string;
};

// ---------- Firm Outside Counsel profile detail & workspace ----------

export async function fetchOutsideCounselProfileDetail(
  counselId: string,
): Promise<OutsideCounselDetail> {
  return apiRequest<OutsideCounselDetail>(
    `/api/outside-counsel/profiles/${encodeURIComponent(counselId)}`,
  );
}

// ---------- Admin External Portal Access + Multi-Task Invite + Revoke ----------

export async function invitePortalUserWithTasks(input: {
  email: string;
  fullName: string;
  role: PortalUserRole;
  matterIds: string[];
  canUpload: boolean;
  canInvoice: boolean;
  canReply: boolean;
  expiresAt?: string | null;
  tasks?: PortalInviteTaskDraft[];
}): Promise<PortalInviteResult & { tasks?: OutsideCounselTask[] }> {
  return apiRequest<PortalInviteResult & { tasks?: OutsideCounselTask[] }>(
    "/api/admin/portal/invitations",
    {
      method: "POST",
      body: {
        email: input.email,
        full_name: input.fullName,
        role: input.role,
        matter_ids: input.matterIds,
        ip_docket_ids: [],
        can_upload: input.canUpload,
        can_invoice: input.canInvoice,
        can_reply: input.canReply,
        expires_at: input.expiresAt ?? null,
        tasks: input.tasks ?? [],
      },
    },
  );
}

export async function fetchAdminMatterPortalGrants(params?: {
  matterId?: string;
  role?: PortalUserRole;
  includeRevoked?: boolean;
}): Promise<{ grants: AdminMatterPortalGrant[] }> {
  const qs = new URLSearchParams();
  if (params?.matterId) qs.set("matter_id", params.matterId);
  if (params?.role) qs.set("role", params.role);
  if (params?.includeRevoked !== undefined) {
    qs.set("include_revoked", String(params.includeRevoked));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest<{ grants: AdminMatterPortalGrant[] }>(
    `/api/admin/portal/matter-grants${suffix}`,
  );
}

export async function revokeMatterPortalGrant(input: {
  grantId: string;
  reason?: string | null;
}): Promise<AdminMatterPortalGrant> {
  return apiRequest<AdminMatterPortalGrant>(
    `/api/admin/portal/matter-grants/${encodeURIComponent(input.grantId)}/revoke`,
    {
      method: "POST",
      body: { reason: input.reason ?? null },
    },
  );
}

// ---------- Firm Matter OC Tasks & Submissions ----------

export async function fetchFirmMatterOcTasks(
  matterId: string,
  params?: { counselId?: string; status?: string },
): Promise<OutsideCounselTaskList> {
  const qs = new URLSearchParams();
  if (params?.counselId) qs.set("counsel_id", params.counselId);
  if (params?.status) qs.set("status", params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest<OutsideCounselTaskList>(
    `/api/outside-counsel/matters/${encodeURIComponent(matterId)}/tasks${suffix}`,
  );
}

export async function createFirmMatterOcTask(
  matterId: string,
  payload: PortalInviteTaskDraft & { portal_user_id: string },
): Promise<OutsideCounselTask> {
  return apiRequest<OutsideCounselTask>(
    `/api/outside-counsel/matters/${encodeURIComponent(matterId)}/tasks`,
    { method: "POST", body: payload },
  );
}

export async function fetchFirmMatterOcSubmissions(
  matterId: string,
  params?: {
    counselId?: string;
    taskId?: string;
    reviewStatus?: string;
    submittedFrom?: string;
    submittedTo?: string;
    q?: string;
  },
): Promise<{ submissions: OutsideCounselSubmission[] }> {
  const qs = new URLSearchParams();
  if (params?.counselId) qs.set("counsel_id", params.counselId);
  if (params?.taskId) qs.set("task_id", params.taskId);
  if (params?.reviewStatus) qs.set("review_status", params.reviewStatus);
  if (params?.submittedFrom) qs.set("submitted_from", params.submittedFrom);
  if (params?.submittedTo) qs.set("submitted_to", params.submittedTo);
  if (params?.q) qs.set("q", params.q);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest<{ submissions: OutsideCounselSubmission[] }>(
    `/api/outside-counsel/matters/${encodeURIComponent(matterId)}/submissions${suffix}`,
  );
}

export async function reviewFirmOcTask(input: {
  matterId: string;
  taskId: string;
  decision: "approve" | "request_changes" | "reject";
  comment?: string | null;
}): Promise<OutsideCounselTask> {
  return apiRequest<OutsideCounselTask>(
    `/api/outside-counsel/matters/${encodeURIComponent(input.matterId)}/tasks/${encodeURIComponent(input.taskId)}/review`,
    {
      method: "POST",
      body: {
        decision: input.decision,
        comment: input.comment ?? null,
      },
    },
  );
}

export async function reassignFirmOcTask(input: {
  matterId: string;
  taskId: string;
  newPortalUserId: string;
  reason?: string | null;
}): Promise<OutsideCounselTask> {
  return apiRequest<OutsideCounselTask>(
    `/api/outside-counsel/matters/${encodeURIComponent(input.matterId)}/tasks/${encodeURIComponent(input.taskId)}/reassign`,
    {
      method: "POST",
      body: {
        new_portal_user_id: input.newPortalUserId,
        reason: input.reason ?? null,
      },
    },
  );
}

export async function cancelFirmOcTask(input: {
  matterId: string;
  taskId: string;
  reason: string;
}): Promise<OutsideCounselTask> {
  return apiRequest<OutsideCounselTask>(
    `/api/outside-counsel/matters/${encodeURIComponent(input.matterId)}/tasks/${encodeURIComponent(input.taskId)}/cancel`,
    {
      method: "POST",
      body: { reason: input.reason },
    },
  );
}

export async function downloadFirmOcTaskFile(input: {
  matterId: string;
  taskId: string;
  fileId: string;
  fallbackFilename: string;
}): Promise<void> {
  const path =
    `/api/outside-counsel/matters/${encodeURIComponent(input.matterId)}` +
    `/tasks/${encodeURIComponent(input.taskId)}/files/${encodeURIComponent(input.fileId)}/download`;
  const { blob, headers } = await apiDownloadRequest(path);
  saveBlob(blob, extractDownloadName(headers, input.fallbackFilename, blob.type));
}

// ---------- Outside Counsel Portal Tasks, Staged Uploads, Preview, Replace-Once, Submit ----------

export async function fetchPortalOcTasks(matterId: string): Promise<OutsideCounselTaskList> {
  return apiRequest<OutsideCounselTaskList>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/tasks`,
  );
}

export async function startPortalOcTask(
  matterId: string,
  taskId: string,
): Promise<OutsideCounselTask> {
  return portalJsonRequest<OutsideCounselTask>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}/start`,
    "POST",
  );
}

export async function uploadPortalOcTaskFile(
  matterId: string,
  taskId: string,
  file: File,
): Promise<OutsideCounselTaskFile> {
  const form = new FormData();
  form.append("file", file);
  return portalMultipartUpload<OutsideCounselTaskFile>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}/files`,
    form,
  );
}

export async function replacePortalOcTaskFile(
  matterId: string,
  taskId: string,
  fileId: string,
  file: File,
): Promise<OutsideCounselTaskFile> {
  const form = new FormData();
  form.append("file", file);
  return portalMultipartUpload<OutsideCounselTaskFile>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}/files/${encodeURIComponent(fileId)}/replace`,
    form,
  );
}

export async function deletePortalOcTaskFile(
  matterId: string,
  taskId: string,
  fileId: string,
): Promise<void> {
  await portalJsonRequest<void>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}/files/${encodeURIComponent(fileId)}`,
    "DELETE",
  );
}

export async function submitPortalOcTask(
  matterId: string,
  taskId: string,
  writtenUpdateText?: string | null,
): Promise<OutsideCounselTask> {
  return portalJsonRequest<OutsideCounselTask>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}/submit`,
    "POST",
    { written_update_text: writtenUpdateText ?? null },
  );
}

export function portalOcTaskFilePreviewPath(
  matterId: string,
  taskId: string,
  fileId: string,
): string {
  return (
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}` +
    `/tasks/${encodeURIComponent(taskId)}/files/${encodeURIComponent(fileId)}/download?inline=true`
  );
}

export async function downloadPortalOcTaskFile(input: {
  matterId: string;
  taskId: string;
  fileId: string;
  fallbackFilename: string;
}): Promise<void> {
  const path =
    `/api/portal/oc/matters/${encodeURIComponent(input.matterId)}` +
    `/tasks/${encodeURIComponent(input.taskId)}/files/${encodeURIComponent(input.fileId)}/download`;
  const { blob, headers } = await apiDownloadRequest(path);
  saveBlob(blob, extractDownloadName(headers, input.fallbackFilename, blob.type));
}

export async function downloadPortalOcReferenceDoc(input: {
  matterId: string;
  taskId: string;
  attachmentId: string;
  fallbackFilename: string;
}): Promise<void> {
  const path =
    `/api/portal/oc/matters/${encodeURIComponent(input.matterId)}` +
    `/tasks/${encodeURIComponent(input.taskId)}/reference-docs/${encodeURIComponent(input.attachmentId)}/download`;
  const { blob, headers } = await apiDownloadRequest(path);
  saveBlob(blob, extractDownloadName(headers, input.fallbackFilename, blob.type));
}

export async function submitPortalOcInvoiceWithTasks(
  matterId: string,
  payload: {
    invoice_number: string;
    issued_on: string;
    due_on?: string | null;
    currency: string;
    line_items: PortalOcInvoiceLineItem[];
    notes?: string | null;
    counsel_firm_name?: string | null;
    counsel_address?: string | null;
    counsel_gstin?: string | null;
    counsel_pan?: string | null;
    linked_task_ids?: string[];
    supersedes_invoice_id?: string | null;
  },
): Promise<PortalOcInvoice> {
  return portalJsonRequest<PortalOcInvoice>(
    `/api/portal/oc/matters/${encodeURIComponent(matterId)}/invoices`,
    "POST",
    payload,
  );
}

// ---------- Extended Matter Invoice Workflow (BUG-045, BUG-067, §10–§11) ----------

export async function fetchMatterInvoicesExtended(
  matterId: string,
): Promise<{ invoices: InvoiceWorkflowRecord[] }> {
  return apiRequest<{ invoices: InvoiceWorkflowRecord[] }>(
    `/api/matters/${encodeURIComponent(matterId)}/invoices-ext`,
  );
}

export async function updateMatterDraftInvoice(input: {
  matterId: string;
  invoiceId: string;
  patch: {
    client_name?: string | null;
    issued_on?: string;
    due_on?: string | null;
    notes?: string | null;
    tax_amount_minor?: number;
    line_items?: Array<{
      description: string;
      category?: string | null;
      sac_hsn?: string | null;
      amount_minor: number;
    }>;
  };
}): Promise<InvoiceWorkflowRecord> {
  return apiRequest<InvoiceWorkflowRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/invoices/${encodeURIComponent(input.invoiceId)}`,
    { method: "PATCH", body: input.patch },
  );
}

export async function issueOcOrDraftInvoice(input: {
  matterId: string;
  invoiceId: string;
  recipientEmail?: string | null;
  notes?: string | null;
}): Promise<InvoiceWorkflowRecord> {
  return apiRequest<InvoiceWorkflowRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/invoices/${encodeURIComponent(input.invoiceId)}/issue-oc`,
    {
      method: "POST",
      body: {
        recipient_email: input.recipientEmail ?? null,
        notes: input.notes ?? null,
      },
    },
  );
}

export async function rejectMatterInvoice(input: {
  matterId: string;
  invoiceId: string;
  rejectionReason: string;
}): Promise<InvoiceWorkflowRecord> {
  return apiRequest<InvoiceWorkflowRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/invoices/${encodeURIComponent(input.invoiceId)}/reject`,
    {
      method: "POST",
      body: { rejection_reason: input.rejectionReason },
    },
  );
}

export async function voidOcMatterInvoice(input: {
  matterId: string;
  invoiceId: string;
  reason?: string | null;
}): Promise<InvoiceWorkflowRecord> {
  return apiRequest<InvoiceWorkflowRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/invoices/${encodeURIComponent(input.invoiceId)}/void-oc`,
    {
      method: "POST",
      body: { reason: input.reason ?? null },
    },
  );
}

export async function recordMatterInvoicePayment(input: {
  matterId: string;
  invoiceId: string;
  amountMinor: number;
  paidOn: string;
  paymentMode: string;
  paymentReference?: string | null;
  notes?: string | null;
}): Promise<InvoiceWorkflowRecord> {
  return apiRequest<InvoiceWorkflowRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/invoices/${encodeURIComponent(input.invoiceId)}/payments`,
    {
      method: "POST",
      body: {
        amount_minor: input.amountMinor,
        paid_on: input.paidOn,
        payment_mode: input.paymentMode,
        payment_reference: input.paymentReference ?? null,
        notes: input.notes ?? null,
      },
    },
  );
}

export async function reviseMatterInvoice(input: {
  matterId: string;
  invoiceId: string;
  invoiceNumber?: string | null;
  issuedOn?: string | null;
  dueOn?: string | null;
  notes?: string | null;
  lineItems: Array<{ description: string; amount_minor: number }>;
}): Promise<InvoiceWorkflowRecord> {
  return apiRequest<InvoiceWorkflowRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/invoices/${encodeURIComponent(input.invoiceId)}/revise`,
    {
      method: "POST",
      body: {
        invoice_number: input.invoiceNumber ?? null,
        issued_on: input.issuedOn ?? null,
        due_on: input.dueOn ?? null,
        notes: input.notes ?? null,
        line_items: input.lineItems,
      },
    },
  );
}
