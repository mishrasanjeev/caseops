import { apiDownloadRequest, apiRequest, fetchBlobWithTimeout } from "./client";
import { API_BASE_URL } from "./config";
import type { components } from "./openapi-types";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import type { DraftTemplateType } from "./endpoints-drafting";
import { downloadApiFileWithPost, saveDownloadedBlob } from "./endpoints-shared";
import { causeListPreviewResponse, type CauseListPreviewResponse, forumCatalogResponse, type ForumCatalogResponse, hearingPack, type HearingPack, matter, type Matter, matterAuditList, type MatterAuditList, matterComplianceListResponse, type MatterComplianceListResponse, matterDashboardSummary, type MatterDashboardSummary, matterHearingFollowUp, type MatterHearingFollowUp, matterHearingPortfolio, type MatterHearingPortfolio, matterPortfolioHealth, type MatterPortfolioHealth, mattersList, type MattersList, matterTag, type MatterTag, matterTagsList, type MatterTagsList, matterTimelineResponse, type MatterTimelineResponse, nextHearingHistoryResponse, type NextHearingHistoryResponse } from "./schemas-matters";

export async function fetchForumCatalog(options?: EndpointRequestOptions): Promise<ForumCatalogResponse> {
  const data = await apiGetRequest<unknown>("/api/courts/forum-catalog", options);
  return forumCatalogResponse.parse(data);
}

export type MatterListParams = {
  /** One Matter by id through the wall-scoped list: absent when hidden, never audited as a denial. */
  id?: string;
  limit?: number;
  cursor?: string | null;
  q?: string;
  client_name?: string;
  opposing_party?: string;
  forum_level?: string;
  court_id?: string;
  status?: string;
  exclude_status?: string;
  created_from?: string;
  created_to?: string;
  next_hearing_from?: string;
  next_hearing_to?: string;
  tag?: string;
  /** Matters carrying any of these tag slugs (sent comma-separated). */
  tags?: string[];
  has_stay?: boolean;
  min_claim_amount_minor?: number;
  max_claim_amount_minor?: number;
  /** Ask the server for every matching Matter's count (`total_count`). */
  include_total?: boolean;
};

export type MatterImportRowStatus =
  | "valid"
  | "invalid"
  | "duplicate"
  | "created"
  | "failed";

export type MatterImportJobStatus =
  | "validated"
  | "importing"
  | "completed"
  | "completed_with_errors"
  | "cancelled"
  | "failed"
  | "expired";

export type MatterImportForumCandidate = {
  forum_catalog_entry_id: string;
  name: string;
  state: string | null;
  district: string | null;
  city: string | null;
  lineage: string;
};

export type MatterImportRow = {
  id: string;
  row_number: number;
  status: MatterImportRowStatus;
  normalized: Record<string, unknown> & {
    forum_candidates?: MatterImportForumCandidate[];
  };
  errors: string[];
  created_matter_id: string | null;
};

export type MatterImportJob = {
  id: string;
  company_id: string;
  filename: string;
  content_type: string | null;
  manifest_format: "csv" | "xlsx" | "json";
  file_size_bytes: number;
  source_sha256: string;
  status: MatterImportJobStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  created_count: number;
  failed_count: number;
  validation_error_count: number;
  error_message: string | null;
  uploaded_by_membership_id: string | null;
  uploaded_by_name: string | null;
  uploaded_by_email: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  imported_at: string | null;
  cancelled_at: string | null;
  rows: MatterImportRow[];
};

export type MatterImportCommitResult = {
  job: MatterImportJob;
  created_matter_ids: string[];
};

export type MatterImportHistory = {
  imports: MatterImportJob[];
  total: number;
};

function appendMatterListParam(
  qs: URLSearchParams,
  key: keyof MatterListParams,
  value: MatterListParams[keyof MatterListParams],
) {
  if (value === undefined || value === null || value === "") return;
  qs.set(key, String(value));
}

export async function listMatters(
  params?: MatterListParams,
  options?: { signal?: AbortSignal },
): Promise<MattersList> {
  const qs = new URLSearchParams();
  appendMatterListParam(qs, "id", params?.id);
  appendMatterListParam(qs, "limit", params?.limit);
  appendMatterListParam(qs, "cursor", params?.cursor);
  appendMatterListParam(qs, "q", params?.q);
  appendMatterListParam(qs, "client_name", params?.client_name);
  appendMatterListParam(qs, "opposing_party", params?.opposing_party);
  appendMatterListParam(qs, "forum_level", params?.forum_level);
  appendMatterListParam(qs, "court_id", params?.court_id);
  appendMatterListParam(qs, "status", params?.status);
  appendMatterListParam(qs, "exclude_status", params?.exclude_status);
  appendMatterListParam(qs, "created_from", params?.created_from);
  appendMatterListParam(qs, "created_to", params?.created_to);
  appendMatterListParam(qs, "next_hearing_from", params?.next_hearing_from);
  appendMatterListParam(qs, "next_hearing_to", params?.next_hearing_to);
  appendMatterListParam(qs, "tag", params?.tag);
  if (params?.tags && params.tags.length > 0) qs.set("tags", params.tags.join(","));
  appendMatterListParam(qs, "has_stay", params?.has_stay);
  appendMatterListParam(qs, "min_claim_amount_minor", params?.min_claim_amount_minor);
  appendMatterListParam(qs, "max_claim_amount_minor", params?.max_claim_amount_minor);
  if (params?.include_total) qs.set("include_total", "true");
  const path = qs.toString() ? `/api/matters/?${qs.toString()}` : "/api/matters/";
  const data = options?.signal
    ? await apiRequest<unknown>(path, { signal: options.signal })
    : await apiRequest<unknown>(path);
  return mattersList.parse(data);
}

export type MatterBulkUpdateRow = {
  row_number: number;
  matter_id: string | null;
  matter_code: string | null;
  status: "valid" | "invalid" | "unchanged" | "changed" | "applied" | "failed";
  errors: string[];
  changes: Record<string, { old: unknown; new: unknown }>;
  expected_updated_at?: string | null;
};

export type MatterBulkUpdateResult = {
  preview_token: string;
  total_rows?: number;
  valid_rows?: number;
  skipped_rows?: number;
  summary?: {
    total_rows: number;
    matched_rows: number;
    changed_rows: number;
    unchanged_rows: number;
    invalid_rows: number;
  };
  applied_rows?: number;
  failed_rows?: number;
  operation_id?: string;
  headers?: string[];
  rows: MatterBulkUpdateRow[];
};

export type MatterBulkUpdateOperation = {
  id: string;
  filename: string;
  format: "csv" | "xlsx";
  status: "completed" | "completed_with_errors" | "stale";
  total_rows: number;
  valid_rows: number;
  changed_rows: number;
  invalid_rows: number;
  applied_rows: number;
  skipped_rows: number;
  failed_rows: number;
  rows: Array<{
    row_number: number;
    matter_code: string | null;
    status: "invalid" | "unchanged" | "applied" | "failed" | "redacted";
    errors: string[];
    changed_fields: string[];
  }>;
  uploader_membership_id: string | null;
  uploader_name: string | null;
  uploader_email: string | null;
  created_at: string;
};

export async function downloadMatterBulkUpdateTemplate(
  format: "csv" | "xlsx",
): Promise<Blob> {
  const { blob } = await apiDownloadRequest(
    `/api/matters/bulk-update/template?format=${format}`,
  );
  return blob;
}

export async function listMatterBulkUpdateHistory(
  limit = 50,
  options?: EndpointRequestOptions,
): Promise<{ operations: MatterBulkUpdateOperation[]; total: number }> {
  return apiGetRequest(`/api/matters/bulk-update/history?limit=${limit}`, options);
}

export async function previewMatterBulkUpdate(file: File): Promise<MatterBulkUpdateResult> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<MatterBulkUpdateResult>("/api/matters/bulk-update/preview", {
    method: "POST",
    body,
  });
}

export async function applyMatterBulkUpdate(input: {
  file: File;
  previewToken: string;
}): Promise<MatterBulkUpdateResult> {
  const body = new FormData();
  body.append("file", input.file);
  body.append("preview_token", input.previewToken);
  return apiRequest<MatterBulkUpdateResult>("/api/matters/bulk-update/apply", {
    method: "POST",
    body,
  });
}

export async function fetchMatterDashboardSummary(params?: {
  upcoming_limit?: number;
  recent_limit?: number;
}, options?: EndpointRequestOptions): Promise<MatterDashboardSummary> {
  const qs = new URLSearchParams();
  if (params?.upcoming_limit) qs.set("upcoming_limit", String(params.upcoming_limit));
  if (params?.recent_limit) qs.set("recent_limit", String(params.recent_limit));
  const path = qs.toString()
    ? `/api/matters/dashboard-summary?${qs.toString()}`
    : "/api/matters/dashboard-summary";
  const data = await apiGetRequest<unknown>(path, options);
  return matterDashboardSummary.parse(data);
}

/** Record that the current user opened a matter so Home "Recently opened" stays current (BUG-001). */
export async function recordMatterOpened(matterId: string): Promise<void> {
  if (!matterId) return;
  try {
    await apiRequest<unknown>(
      `/api/matters/${encodeURIComponent(matterId)}/recent-view`,
      { method: "POST" },
    );
  } catch {
    // Best-effort tracking — never block matter navigation.
  }
}

export async function fetchMatterPortfolioHealth(options?: EndpointRequestOptions): Promise<MatterPortfolioHealth> {
  const data = await apiGetRequest<unknown>("/api/matters/portfolio-health", options);
  return matterPortfolioHealth.parse(data);
}

export async function fetchMatterHearingPortfolio(params?: {
  date?: string;
  /** Only hearings on or after the workspace's calendar day (ignored with `date`). */
  upcoming?: boolean;
  limit?: number;
  cursor?: string | null;
  include_total?: boolean;
}, options?: EndpointRequestOptions): Promise<MatterHearingPortfolio> {
  const qs = new URLSearchParams();
  if (params?.date) qs.set("date", params.date);
  if (params?.upcoming) qs.set("upcoming", "true");
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.include_total !== undefined) qs.set("include_total", String(params.include_total));
  const path = qs.toString()
    ? `/api/matters/hearing-portfolio?${qs.toString()}`
    : "/api/matters/hearing-portfolio";
  const data = await apiGetRequest<unknown>(path, options);
  return matterHearingPortfolio.parse(data);
}

export async function fetchMatterHearingFollowUp(params?: {
  limit?: number;
  /** Rows to skip in each returned queue. */
  offset?: number;
  /** Keyset cursor for one queue (`queue` must be set when using `cursor`). */
  cursor?: string | null;
  include_total?: boolean;
  /** Read one queue's rows only; both counts are returned when include_total is true. */
  queue?: "overdue" | "missing_date";
}, options?: EndpointRequestOptions): Promise<MatterHearingFollowUp> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.offset) qs.set("offset", String(params.offset));
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.include_total !== undefined) qs.set("include_total", String(params.include_total));
  if (params?.queue) qs.set("queue", params.queue);
  const path = qs.toString()
    ? `/api/matters/hearing-follow-up?${qs.toString()}`
    : "/api/matters/hearing-follow-up";
  const data = await apiGetRequest<unknown>(path, options);
  return matterHearingFollowUp.parse(data);
}

export async function listMatterTags(options?: EndpointRequestOptions): Promise<MatterTagsList> {
  const data = await apiGetRequest<unknown>("/api/matter-tags/", options);
  return matterTagsList.parse(data);
}

/** Create a tenant tag (owners and admins: `matter_access:manage`). */
export async function createMatterTag(input: { name: string }): Promise<MatterTag> {
  const data = await apiRequest<unknown>("/api/matter-tags/", {
    method: "POST",
    body: { name: input.name },
  });
  return matterTag.parse(data);
}

/** Members the Matter save accepts as responsible lawyer (Matter editors). */
export async function fetchResponsibleLawyerCandidates(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<{ matter_id: string; membership_ids: string[] }> {
  return apiGetRequest<{ matter_id: string; membership_ids: string[] }>(
    `/api/matters/${encodeURIComponent(matterId)}/responsible-lawyer-candidates`, options,
  );
}

/** Rename a tenant tag (owners and admins). Its slug follows the name. */
export async function renameMatterTag(input: { tagId: string; name: string }): Promise<MatterTag> {
  const data = await apiRequest<unknown>(`/api/matter-tags/${encodeURIComponent(input.tagId)}`, {
    method: "PATCH",
    body: { name: input.name },
  });
  return matterTag.parse(data);
}

/** Delete a tenant tag and its assignments (owners and admins). */
export async function deleteMatterTag(tagId: string): Promise<void> {
  await apiRequest<unknown>(`/api/matter-tags/${encodeURIComponent(tagId)}`, { method: "DELETE" });
}

/** Attach an existing tag to one Matter (Matter editors). Idempotent. */
export async function assignMatterTag(input: { matterId: string; tagId: string }): Promise<void> {
  await apiRequest<unknown>(`/api/matters/${encodeURIComponent(input.matterId)}/tags`, {
    method: "POST",
    body: { tag_id: input.tagId, source: "manual" },
  });
}

/** Detach a tag from one Matter (Matter editors). */
export async function removeMatterTag(input: { matterId: string; tagId: string }): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${encodeURIComponent(input.matterId)}/tags/${encodeURIComponent(input.tagId)}`,
    { method: "DELETE" },
  );
}

export async function bulkAssignMatterTag(input: {
  matterIds: string[];
  tagId: string;
}): Promise<{ assigned_count: number; skipped_count: number }> {
  return apiRequest<{ assigned_count: number; skipped_count: number }>(
    "/api/matters/bulk-tags",
    {
      method: "POST",
      body: {
        matter_ids: input.matterIds,
        tag_id: input.tagId,
        source: "bulk",
      },
    },
  );
}

export async function fetchMatter(matterId: string, options?: EndpointRequestOptions): Promise<Matter> {
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}`, options);
  return matter.parse(data);
}

export async function fetchMatterTimeline(input: {
  matterId: string;
  sort?: "asc" | "desc";
  type?: string;
  cursor?: string | null;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<MatterTimelineResponse> {
  const qs = new URLSearchParams();
  if (input.sort) qs.set("sort", input.sort);
  if (input.type && input.type !== "all") qs.set("types", input.type);
  if (input.cursor) qs.set("cursor", input.cursor);
  if (input.limit) qs.set("limit", String(input.limit));
  const path = `/api/matters/${input.matterId}/timeline${
    qs.toString() ? `?${qs.toString()}` : ""
  }`;
  const data = await apiGetRequest<unknown>(path, options);
  return matterTimelineResponse.parse(data);
}

// Phase C-3c (MOD-TS-016, 2026-04-25): toggle the per-matter
// outside-counsel cross-visibility flag. Backend gates on
// matters:edit capability and writes an audit row.
export async function setMatterOcCrossVisibility(
  matterId: string,
  enabled: boolean,
  expectedUpdatedAt: string,
): Promise<Matter> {
  const data = await apiRequest<unknown>(`/api/matters/${matterId}`, {
    method: "PATCH",
    body: {
      oc_cross_visibility_enabled: enabled,
      expected_updated_at: expectedUpdatedAt,
    },
  });
  return matter.parse(data);
}

// Strict Ledger #5 (BUG-013 in-app visibility, 2026-04-22):
// per-matter reminder rows the matter cockpit Hearings tab shows
// alongside each hearing. Mirrors the admin notifications data
// but matter-scoped + visible to anyone with `matters:read`.
export type MatterReminderRecord = {
  id: string;
  hearing_id: string;
  recipient_email: string | null;
  channel: string;
  status: "queued" | "sent" | "delivered" | "failed" | "cancelled";
  scheduled_for: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  last_error: string | null;
  attempts: number;
};

export type MatterRemindersResponse = {
  matter_id: string;
  reminders: MatterReminderRecord[];
};

export async function listMatterReminders(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<MatterRemindersResponse> {
  return apiGetRequest<MatterRemindersResponse>(
    `/api/matters/${matterId}/reminders`, options,
  );
}

// Pre-submit guard for the intake → matter promotion dialog
// (BUG-021 / Strict Ledger #3). Returns whether the matter_code is
// free in the current tenant + a one-click suggestion when taken.
// Intentionally minimal contract — `available` is the only field
// the UI must branch on; `suggestion` and `reason` are display-only.
export type MatterCodeAvailability = {
  available: boolean;
  normalised: string;
  suggestion: string | null;
  reason: string | null;
};

export async function checkMatterCodeAvailable(
  code: string,
  options?: EndpointRequestOptions,
): Promise<MatterCodeAvailability> {
  const params = new URLSearchParams({ code });
  return apiGetRequest<MatterCodeAvailability>(
    `/api/matters/code-available?${params.toString()}`, options,
  );
}

export async function fetchMatterWorkspace(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<unknown> {
  return apiRequest<unknown>(`/api/matters/${encodeURIComponent(matterId)}/workspace`, {
    signal: options?.signal,
  });
}

export type MatterTaskRecord = {
  id: string;
  matter_id: string;
  created_by_membership_id: string | null;
  created_by_name: string | null;
  owner_membership_id: string | null;
  owner_name: string | null;
  title: string;
  description: string | null;
  due_on: string | null;
  status: "todo" | "in_progress" | "blocked" | "completed" | "cancelled";
  priority: "low" | "medium" | "high" | "urgent";
  source_type: "user" | "proceeding_intelligence";
  source_ref_id: string | null;
  source_label: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type MatterTaskCreateInput = {
  title: string;
  description?: string | null;
  owner_membership_id?: string | null;
  due_on?: string | null;
  status?: "todo" | "in_progress" | "blocked" | "completed";
  priority?: MatterTaskRecord["priority"];
};

export type MatterTaskUpdateInput = Partial<MatterTaskCreateInput>;

export type MatterTaskListResponse = {
  matter_id: string;
  tasks: MatterTaskRecord[];
};

export async function listMatterTasks(
  matterId: string,
  options: { includeCompleted?: boolean; signal?: AbortSignal } = {},
): Promise<MatterTaskListResponse> {
  const params = new URLSearchParams();
  if (options.includeCompleted !== undefined) {
    params.set("include_completed", String(options.includeCompleted));
  }
  const qs = params.toString();
  return apiGetRequest<MatterTaskListResponse>(
    `/api/matters/${matterId}/tasks${qs ? `?${qs}` : ""}`, options,
  );
}

export async function createMatterTask(
  matterId: string,
  input: MatterTaskCreateInput,
): Promise<MatterTaskRecord> {
  return apiRequest<MatterTaskRecord>(`/api/matters/${matterId}/tasks`, {
    method: "POST",
    body: input,
  });
}

export async function updateMatterTask(
  matterId: string,
  taskId: string,
  input: MatterTaskUpdateInput,
): Promise<MatterTaskRecord> {
  return apiRequest<MatterTaskRecord>(`/api/matters/${matterId}/tasks/${taskId}`, {
    method: "PATCH",
    body: input,
  });
}

export type MatterDeadlineRecord = {
  id: string;
  matter_id: string;
  source: string;
  kind: string;
  title: string;
  notes: string | null;
  due_on: string;
  status: "open" | "done" | "cancelled" | "missed";
  assignee_membership_id: string | null;
  source_ref_type: string | null;
  source_ref_id: string | null;
  created_by_membership_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type MatterDeadlineCreateInput = {
  source?: "custom";
  kind?: string;
  title: string;
  notes?: string | null;
  due_on: string;
  assignee_membership_id?: string | null;
};

export type MatterDeadlineUpdateInput = {
  title?: string;
  notes?: string | null;
  due_on?: string;
  status?: MatterDeadlineRecord["status"];
  assignee_membership_id?: string | null;
};

export type MatterDeadlineListResponse = {
  matter_id: string;
  deadlines: MatterDeadlineRecord[];
};

export async function listMatterDeadlines(
  matterId: string,
  options: { includeDone?: boolean; signal?: AbortSignal } = {},
): Promise<MatterDeadlineListResponse> {
  const params = new URLSearchParams();
  if (options.includeDone !== undefined) {
    params.set("include_done", String(options.includeDone));
  }
  const qs = params.toString();
  return apiGetRequest<MatterDeadlineListResponse>(
    `/api/matters/${matterId}/deadlines${qs ? `?${qs}` : ""}`, options,
  );
}

export async function createMatterDeadline(
  matterId: string,
  input: MatterDeadlineCreateInput,
): Promise<MatterDeadlineRecord> {
  return apiRequest<MatterDeadlineRecord>(`/api/matters/${matterId}/deadlines`, {
    method: "POST",
    body: input,
  });
}

export async function updateMatterDeadline(
  matterId: string,
  deadlineId: string,
  input: MatterDeadlineUpdateInput,
): Promise<MatterDeadlineRecord> {
  return apiRequest<MatterDeadlineRecord>(
    `/api/matters/${matterId}/deadlines/${deadlineId}`,
    {
      method: "PATCH",
      body: input,
    },
  );
}

export type MatterAuditFilters = {
  since?: string;
  until?: string;
  actor?: string;
  action?: string;
  keyword?: string;
  limit?: number;
  offset?: number;
  cursor?: string | null;
  include_total?: boolean;
};

function matterAuditParams(filters?: MatterAuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (!filters) return params;
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  return params;
}

export async function listMatterAuditEvents(
  matterId: string,
  filters?: MatterAuditFilters,
  options?: EndpointRequestOptions,
): Promise<MatterAuditList> {
  const params = matterAuditParams(filters);
  const query = params.toString();
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/audit-events${query ? `?${query}` : ""}`, options,
  );
  return matterAuditList.parse(data);
}

export function matterAuditExportUrl(
  matterId: string,
  filters?: MatterAuditFilters & { format?: "jsonl" | "csv" },
): string {
  const params = matterAuditParams(filters);
  params.set("format", filters?.format ?? "jsonl");
  return `${API_BASE_URL}/api/matters/${matterId}/audit-events/export?${params.toString()}`;
}

// --- Manual hearing scheduling (BUG-004 fix, 2026-04-20) ---
// Lets a lawyer schedule a hearing from the matter page even when the
// matter has no third-party court-sync feed. Backend endpoint
// POST /api/matters/{id}/hearings has existed for a while; we just
// didn't expose it on the web. Shape mirrors
// schemas.matters.MatterHearingCreateRequest.

export type MatterHearingCreateInput = {
  matterId: string;
  hearing_on: string;  // ISO date "yyyy-mm-dd"
  forum_name: string;
  purpose: string;
  judge_name?: string | null;
  outcome_note?: string | null;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
  hearing_mode?: "physical" | "virtual" | "hybrid" | "unknown";
  location_text?: string | null;
  meeting_url?: string | null;
  court_number?: string | null;
  item_number?: string | null;
  cause_list_notes?: string | null;
  // Omitted means the API default (in-app and email).
  reminder_channels?: Array<"in_app" | "email" | "sms" | "whatsapp">;
};

export async function createMatterHearing(
  input: MatterHearingCreateInput,
): Promise<unknown> {
  const { matterId, ...body } = input;
  return apiRequest<unknown>(`/api/matters/${matterId}/hearings`, {
    method: "POST",
    body,
  });
}

export type MatterHearingUpdateInput = {
  matterId: string;
  hearingId: string;
  hearing_on?: string | null;
  outcome_note?: string | null;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
  hearing_mode?: "physical" | "virtual" | "hybrid" | "unknown";
  location_text?: string | null;
  meeting_url?: string | null;
  court_number?: string | null;
  item_number?: string | null;
  cause_list_notes?: string | null;
  create_follow_up?: boolean | null;
};

export async function updateMatterHearing(
  input: MatterHearingUpdateInput,
): Promise<unknown> {
  const { matterId, hearingId, ...body } = input;
  return apiRequest<unknown>(`/api/matters/${matterId}/hearings/${hearingId}`, {
    method: "PATCH",
    body,
  });
}

// BUG-032 (Hari 2026-05-09) — manual court-order create. The hearings
// page Orders-on-file card needs an explicit Add-order affordance;
// court-sync was the only path that produced rows before. Optional
// `orderAttachmentId` references an attachment uploaded ahead of this
// call via the existing POST /api/matters/{id}/attachments route, so
// file validation, ClamAV scan, and storage backends stay in one
// place. Workspace `court_orders` array is what the documents page
// Linked-order selector feeds from; callers should invalidate the
// `["matters", matterId, "workspace"]` query key on success.
export type MatterCourtOrderCreateInput = {
  matterId: string;
  order_date: string;
  title: string;
  summary: string;
  source?: string;
  source_reference?: string | null;
  order_text?: string | null;
  bench_name?: string | null;
  judge_names?: string[] | null;
  order_attachment_id?: string | null;
  order_kind?:
    | "daily_order"
    | "interim_order"
    | "stay_order"
    | "final_judgment"
    | "other"
    | null;
  is_interim_order?: boolean;
  stay_status?:
    | "none"
    | "granted"
    | "continued"
    | "modified"
    | "vacated"
    | "unknown"
    | null;
  stay_effective_until?: string | null;
};

export async function createMatterCourtOrder(
  input: MatterCourtOrderCreateInput,
): Promise<unknown> {
  const { matterId, ...body } = input;
  return apiRequest<unknown>(`/api/matters/${matterId}/court-orders`, {
    method: "POST",
    body,
  });
}

// --- Conflict checks (PG-001) ---
// Backend endpoints: POST /api/matters/{id}/conflict-checks (capability:
// conflicts:run), GET /api/matters/{id}/conflict-checks, PATCH
// /api/conflict-checks/{id} (capability: conflicts:resolve).
// Shape mirrors schemas.conflicts.

export type ConflictCandidate = {
  kind: "client" | "matter" | "contact";
  id: string;
  name: string;
  overlap_reason: string;
  similarity: number;
};

export type ConflictCheckRecord = {
  id: string;
  matter_id: string;
  opposing_party_name: string;
  related_party_names: string[];
  candidates: ConflictCandidate[];
  status: "pending" | "cleared" | "conflicted" | "waived";
  resolution_note: string | null;
  resolved_by_membership_id: string | null;
  resolved_at: string | null;
  ran_by_membership_id: string | null;
  matter_lifecycle_version: number;
  ran_at: string;
  created_at: string;
};

export type ConflictCheckListResponse = {
  matter_id: string;
  checks: ConflictCheckRecord[];
};

export async function runConflictCheck(input: {
  matterId: string;
  opposing_party_name: string;
  related_party_names: string[];
}): Promise<ConflictCheckRecord> {
  const { matterId, ...body } = input;
  return apiRequest<ConflictCheckRecord>(
    `/api/matters/${matterId}/conflict-checks`,
    { method: "POST", body },
  );
}

export async function listConflictChecks(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<ConflictCheckListResponse> {
  return apiRequest<ConflictCheckListResponse>(
    `/api/matters/${matterId}/conflict-checks`,
    { signal: options?.signal },
  );
}

export async function resolveConflictCheck(input: {
  checkId: string;
  status: "cleared" | "conflicted" | "waived";
  resolution_note?: string | null;
}): Promise<ConflictCheckRecord> {
  const { checkId, ...body } = input;
  return apiRequest<ConflictCheckRecord>(
    `/api/conflict-checks/${checkId}`,
    { method: "PATCH", body },
  );
}

// --- Court-sync (BG-012) ---
// Backend endpoint: POST /api/matters/{id}/court-sync/pull (capability:
// court_sync:run). Runs as a BackgroundTask; the response carries the
// enqueued job state.

export type MatterCourtSyncJob = {
  id: string;
  matter_id: string;
  status: "pending" | "running" | "completed" | "failed";
  started_at: string | null;
  finished_at: string | null;
  imported_cause_list_entries: number;
  imported_court_orders: number;
  error_message: string | null;
  created_at: string;
};

export async function pullMatterCourtSync(input: {
  matterId: string;
}): Promise<MatterCourtSyncJob> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/court-sync/pull`,
    { method: "POST", body: {} },
  );
  return data as MatterCourtSyncJob;
}

export async function generateHearingPack(input: {
  matterId: string;
  hearingId: string;
}): Promise<HearingPack> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearings/${input.hearingId}/pack`,
    { method: "POST", body: {} },
  );
  return hearingPack.parse(data);
}

export async function fetchHearingPack(input: {
  matterId: string;
  hearingId: string;
}, options?: EndpointRequestOptions): Promise<HearingPack | null> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${input.matterId}/hearings/${input.hearingId}/pack`, options,
  );
  if (data === null) return null;
  return hearingPack.parse(data);
}

export async function reviewHearingPack(input: {
  matterId: string;
  packId: string;
}): Promise<HearingPack> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearing-packs/${input.packId}/review`,
    { method: "POST", body: {} },
  );
  return hearingPack.parse(data);
}

export async function completeHearing(input: {
  matterId: string;
  hearingId: string;
  outcomeNote?: string;
  createFollowUp?: boolean;
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/matters/${input.matterId}/hearings/${input.hearingId}`,
    {
      method: "PATCH",
      body: {
        status: "completed",
        outcome_note: input.outcomeNote ?? null,
        create_follow_up: input.createFollowUp ?? null,
      },
    },
  );
}

// PG-004 (2026-05-01) — Today cockpit feed.
type TodayMatterRef = {
  id: string;
  title: string;
  matter_code: string;
};

export type TodayHearing = {
  id: string;
  matter: TodayMatterRef;
  hearing_on: string; // ISO date
  forum_name: string;
  judge_name: string | null;
  purpose: string;
};

export type TodayTask = {
  id: string;
  matter: TodayMatterRef;
  title: string;
  due_on: string | null; // ISO date
  status: string;
  priority: string;
  overdue: boolean;
};

export type TodayDraftInReview = {
  id: string;
  matter: TodayMatterRef;
  title: string;
  draft_type: string;
  template_type: DraftTemplateType | null;
  updated_at_iso: string;
};

export type TodayInvoice = {
  id: string;
  matter: TodayMatterRef;
  invoice_number: string | null;
  total_amount_minor: number;
  currency: string;
  due_on: string;
  days_overdue: number;
  status: string;
};

export type TodayDeadline = {
  id: string;
  matter: TodayMatterRef;
  title: string;
  due_on: string;
  severity: string;
  days_until: number;
};

// Stream keys are stable; the metadata maps below are keyed by these.
export type TodayStreamKey =
  | "hearings_next_7d"
  | "tasks_due_or_overdue"
  | "drafts_in_review"
  | "overdue_invoices"
  | "deadlines_next_7d"
  | "ip_coverage_actions";

export type TodayIpCoverageAction = {
  coverage_id: string;
  docket_id: string;
  docket_title: string;
  deadline_title: string | null;
  due_on: string | null;
  days_until: number | null;
  critical: boolean;
  // Two different acts: deciding blocks a colleague until answered,
  // acknowledging is what stops a critical item escalating.
  kind: "decide_transfer" | "acknowledge";
  responsible_label: string;
  reason: string | null;
};

export type TodayView = {
  today: string;
  horizon_days: number;
  hearings_next_7d: TodayHearing[];
  tasks_due_or_overdue: TodayTask[];
  drafts_in_review: TodayDraftInReview[];
  overdue_invoices: TodayInvoice[];
  deadlines_next_7d: TodayDeadline[];
  // Optional so an older API (before this stream existed) still renders.
  ip_coverage_actions?: TodayIpCoverageAction[];
  // Additive bounding metadata (response-shape extension, not a
  // breaking change). Optional on the client so a new web bundle
  // talking to an older API — or vice versa — degrades gracefully:
  // absent metadata simply means "no truncation affordance".
  stream_limits?: Record<TodayStreamKey, number>;
  stream_counts?: Record<TodayStreamKey, number>;
  stream_truncated?: Record<TodayStreamKey, boolean>;
};

export async function fetchTodayView(input?: {
  horizonDays?: number;
}, options?: EndpointRequestOptions): Promise<TodayView> {
  const params = new URLSearchParams();
  if (input?.horizonDays) params.set("horizon_days", String(input.horizonDays));
  const qs = params.toString();
  return apiGetRequest<TodayView>(`/api/me/today${qs ? `?${qs}` : ""}`, options);
}

// PG-004 follow-up (2026-05-01) — per-matter Next-action card.
export type NextAction = {
  kind: "hearing" | "task" | "draft" | "invoice" | "deadline";
  label: string;
  detail: string;
  severity: "urgent" | "soon" | "normal";
  href: string;
  due_on_iso: string | null;
};

export async function fetchMatterNextAction(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<NextAction | null> {
  return apiRequest<NextAction | null>(
    `/api/matters/${matterId}/next-action`,
    { signal: options?.signal },
  );
}

export type MatterAttachmentProcessingStatus =
  | "pending"
  | "indexed"
  | "needs_ocr"
  | "failed";

export type MatterDocumentType =
  | "complaint_petition"
  | "notice"
  | "vakalatnama"
  | "pleading_reply"
  | "affidavit"
  | "chief_affidavit"
  | "counter_affidavit"
  | "evidence"
  | "written_submission"
  | "interim_application"
  | "order_judgment"
  | "correspondence"
  | "research"
  | "billing"
  | "other";

export type MatterLifecycleStage =
  | "initiation"
  | "pleadings"
  | "interim_applications"
  | "evidence"
  | "arguments"
  | "orders"
  | "post_order"
  | "administrative"
  | "other";

export type MatterAttachmentRecord = {
  id: string;
  matter_id: string;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
  processing_status: MatterAttachmentProcessingStatus;
  extraction_error: string | null;
  document_type: MatterDocumentType | null;
  lifecycle_stage: MatterLifecycleStage | null;
  document_date: string | null;
  notice_source: string | null;
  notice_subject: string | null;
  notice_received_on: string | null;
  notice_response: string | null;
  notice_direction: string | null;
  notice_type: string | null;
  notice_mode: string | null;
  notice_authority: string | null;
  notice_received_from: string | null;
  notice_summary: string | null;
  notice_remarks: string | null;
  notice_status: string | null;
  notice_department: string | null;
  notice_internal_spoc: string | null;
  notice_internal_remarks: string | null;
  notice_amount_minor: number | null;
  notice_dispute_amount_minor: number | null;
  notice_recovered_amount_minor: number | null;
  notice_currency: string | null;
  notice_reply_due_on: string | null;
  notice_reply_required: boolean;
  notice_reply_sent: boolean;
  notice_reply_sent_on: string | null;
  notice_reply_status: string | null;
  notice_reply_days_remaining: number | null;
  notice_sent_on: string | null;
  notice_counsel_engaged: string | null;
  notice_parent_attachment_id: string | null;
  notice_document_role: string | null;
  notice_reply_deadline_id: string | null;
  notice_reminder_offsets: number[];
  sequence_index: number | null;
  linked_court_order_id: string | null;
  hearing_id: string | null;
  created_at: string;
};

export async function uploadMatterAttachment(input: {
  matterId: string;
  file: File;
  documentType?: MatterDocumentType | null;
  lifecycleStage?: MatterLifecycleStage | null;
  documentDate?: string | null;
  noticeSource?: string | null;
  noticeSubject?: string | null;
  noticeReceivedOn?: string | null;
  noticeResponse?: string | null;
  noticeDirection?: string | null;
  noticeType?: string | null;
  noticeMode?: string | null;
  noticeAuthority?: string | null;
  noticeReceivedFrom?: string | null;
  noticeSummary?: string | null;
  noticeRemarks?: string | null;
  noticeStatus?: string | null;
  noticeDepartment?: string | null;
  noticeInternalSpoc?: string | null;
  noticeInternalRemarks?: string | null;
  noticeAmountMinor?: number | null;
  noticeDisputeAmountMinor?: number | null;
  noticeRecoveredAmountMinor?: number | null;
  noticeCurrency?: string | null;
  noticeReplyDueOn?: string | null;
  noticeReplyRequired?: boolean | null;
  noticeReplySent?: boolean | null;
  noticeReplySentOn?: string | null;
  noticeSentOn?: string | null;
  noticeCounselEngaged?: string | null;
  noticeParentAttachmentId?: string | null;
  noticeDocumentRole?: string | null;
  sequenceIndex?: number | null;
  linkedCourtOrderId?: string | null;
  hearingId?: string | null;
  /** Record a primary notice whose details match an existing one (audited). */
  allowDuplicate?: boolean;
}): Promise<MatterAttachmentRecord> {
  const body = new FormData();
  body.append("file", input.file);
  if (input.documentType) body.append("document_type", input.documentType);
  if (input.lifecycleStage) body.append("lifecycle_stage", input.lifecycleStage);
  if (input.documentDate) body.append("document_date", input.documentDate);
  if (input.noticeSource) body.append("notice_source", input.noticeSource);
  if (input.noticeSubject) body.append("notice_subject", input.noticeSubject);
  if (input.noticeReceivedOn) body.append("notice_received_on", input.noticeReceivedOn);
  if (input.noticeResponse) body.append("notice_response", input.noticeResponse);
  if (input.noticeDirection) body.append("notice_direction", input.noticeDirection);
  if (input.noticeType) body.append("notice_type", input.noticeType);
  if (input.noticeMode) body.append("notice_mode", input.noticeMode);
  if (input.noticeAuthority) body.append("notice_authority", input.noticeAuthority);
  if (input.noticeReceivedFrom) body.append("notice_received_from", input.noticeReceivedFrom);
  if (input.noticeSummary) body.append("notice_summary", input.noticeSummary);
  if (input.noticeRemarks) body.append("notice_remarks", input.noticeRemarks);
  if (input.noticeStatus) body.append("notice_status", input.noticeStatus);
  if (input.noticeDepartment) body.append("notice_department", input.noticeDepartment);
  if (input.noticeInternalSpoc) body.append("notice_internal_spoc", input.noticeInternalSpoc);
  if (input.noticeInternalRemarks) {
    body.append("notice_internal_remarks", input.noticeInternalRemarks);
  }
  if (input.noticeAmountMinor !== undefined && input.noticeAmountMinor !== null) {
    body.append("notice_amount_minor", String(input.noticeAmountMinor));
  }
  if (
    input.noticeDisputeAmountMinor !== undefined &&
    input.noticeDisputeAmountMinor !== null
  ) {
    body.append("notice_dispute_amount_minor", String(input.noticeDisputeAmountMinor));
  }
  if (
    input.noticeRecoveredAmountMinor !== undefined &&
    input.noticeRecoveredAmountMinor !== null
  ) {
    body.append("notice_recovered_amount_minor", String(input.noticeRecoveredAmountMinor));
  }
  if (input.noticeCurrency) body.append("notice_currency", input.noticeCurrency);
  if (input.noticeReplyDueOn) body.append("notice_reply_due_on", input.noticeReplyDueOn);
  if (input.noticeReplyRequired !== undefined && input.noticeReplyRequired !== null) {
    body.append("notice_reply_required", String(input.noticeReplyRequired));
  }
  if (input.noticeReplySent !== undefined && input.noticeReplySent !== null) {
    body.append("notice_reply_sent", String(input.noticeReplySent));
  }
  if (input.noticeReplySentOn) body.append("notice_reply_sent_on", input.noticeReplySentOn);
  if (input.noticeSentOn) body.append("notice_sent_on", input.noticeSentOn);
  if (input.noticeCounselEngaged) {
    body.append("notice_counsel_engaged", input.noticeCounselEngaged);
  }
  if (input.noticeParentAttachmentId) {
    body.append("notice_parent_attachment_id", input.noticeParentAttachmentId);
  }
  if (input.noticeDocumentRole) body.append("notice_document_role", input.noticeDocumentRole);
  if (input.sequenceIndex !== undefined && input.sequenceIndex !== null) {
    body.append("sequence_index", String(input.sequenceIndex));
  }
  if (input.linkedCourtOrderId) {
    body.append("linked_court_order_id", input.linkedCourtOrderId);
  }
  if (input.hearingId) {
    body.append("hearing_id", input.hearingId);
  }
  if (input.allowDuplicate) body.append("allow_duplicate", "true");
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/attachments`,
    { method: "POST", body },
  );
  return data as MatterAttachmentRecord;
}

export async function updateMatterAttachmentMetadata(input: {
  matterId: string;
  attachmentId: string;
  document_type?: MatterDocumentType | null;
  lifecycle_stage?: MatterLifecycleStage | null;
  document_date?: string | null;
  notice_source?: string | null;
  notice_subject?: string | null;
  notice_received_on?: string | null;
  notice_response?: string | null;
  notice_direction?: string | null;
  notice_type?: string | null;
  notice_mode?: string | null;
  notice_authority?: string | null;
  notice_received_from?: string | null;
  notice_summary?: string | null;
  notice_remarks?: string | null;
  notice_status?: string | null;
  notice_department?: string | null;
  notice_internal_spoc?: string | null;
  notice_internal_remarks?: string | null;
  notice_amount_minor?: number | null;
  notice_dispute_amount_minor?: number | null;
  notice_recovered_amount_minor?: number | null;
  notice_currency?: string | null;
  notice_reply_due_on?: string | null;
  notice_reply_required?: boolean | null;
  notice_reply_sent?: boolean | null;
  notice_reply_sent_on?: string | null;
  notice_sent_on?: string | null;
  notice_counsel_engaged?: string | null;
  notice_parent_attachment_id?: string | null;
  notice_document_role?: string | null;
  notice_reminder_offsets?: number[] | null;
  sequence_index?: number | null;
  linked_court_order_id?: string | null;
  hearing_id?: string | null;
}): Promise<MatterAttachmentRecord> {
  const { matterId, attachmentId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/attachments/${attachmentId}/metadata`,
    { method: "PATCH", body },
  );
  return data as MatterAttachmentRecord;
}

/** One record linked to a matter document, from the deletion preview. */
export type MatterDocumentDependency = {
  kind: string;
  /** True when it prevents deletion until resolved. */
  blocking: boolean;
  label: string;
  /** How to resolve a blocker, or what deleting does to the record. */
  detail: string;
  record_id?: string | null;
  count: number;
  href?: string | null;
};

export type MatterDocumentDeletionPreview = {
  matter_id: string;
  attachment_id: string;
  filename: string;
  already_deleted: boolean;
  deletable: boolean;
  blocking: MatterDocumentDependency[];
  informational: MatterDocumentDependency[];
  /** Echoed on delete; a changed set of dependencies is refused (409). */
  dependency_fingerprint: string;
  retention_note: string;
};

export type MatterDocumentDeletionResult = {
  matter_id: string;
  attachment_id: string;
  filename: string;
  deleted_at: string;
  deleted_by_membership_id: string | null;
  reason: string;
  already_deleted: boolean;
  retention_note: string;
};

export async function fetchMatterDocumentDeletionPreview(input: {
  matterId: string;
  attachmentId: string;
}, options?: EndpointRequestOptions): Promise<MatterDocumentDeletionPreview> {
  return apiGetRequest<MatterDocumentDeletionPreview>(
    `/api/matters/${encodeURIComponent(input.matterId)}/attachments/${encodeURIComponent(
      input.attachmentId,
    )}/deletion-preview`, options,
  );
}

/** Delete a matter document: it is hidden everywhere and retained, never destroyed. */
export async function deleteMatterDocument(input: {
  matterId: string;
  attachmentId: string;
  reason: string;
  expectedDependencyFingerprint: string;
}): Promise<MatterDocumentDeletionResult> {
  return apiRequest<MatterDocumentDeletionResult>(
    `/api/matters/${encodeURIComponent(input.matterId)}/attachments/${encodeURIComponent(
      input.attachmentId,
    )}`,
    {
      method: "DELETE",
      body: {
        reason: input.reason,
        expected_dependency_fingerprint: input.expectedDependencyFingerprint,
      },
    },
  );
}

export async function retryMatterAttachment(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterAttachmentRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/retry`,
    { method: "POST", body: {} },
  );
  return data as MatterAttachmentRecord;
}

export async function reindexMatterAttachment(input: {
  matterId: string;
  attachmentId: string;
}): Promise<MatterAttachmentRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/reindex`,
    { method: "POST", body: {} },
  );
  return data as MatterAttachmentRecord;
}

// Sprint Q11 — attachment download URL helper for the inline PDF
// viewer. The API streams the bytes directly, so we construct the
// absolute URL (including the API host) and let the browser fetch it
// with the cookie/bearer attached. Returning a Blob would force us
// to keep the PDF in JS memory; streaming through <object>/<iframe>
// is what react-pdf prefers.
export function matterAttachmentDownloadUrl(input: {
  matterId: string;
  attachmentId: string;
  inline?: boolean;
}): string {
  const base = `${API_BASE_URL}/api/matters/${input.matterId}/attachments/${input.attachmentId}/download`;
  return input.inline ? `${base}?inline=true` : base;
}

export async function fetchMatterAttachmentBlob(input: {
  matterId: string;
  attachmentId: string;
  inline?: boolean;
  signal?: AbortSignal;
}): Promise<Blob> {
  const path = `/api/matters/${encodeURIComponent(input.matterId)}/attachments/${encodeURIComponent(input.attachmentId)}/download${input.inline ? "?inline=true" : ""}`;
  const { blob } = await apiDownloadRequest(path, { signal: input.signal });
  return blob;
}

// OCR & Translate: versions of a matter document produced by OCR and
// machine translation. Every call goes to CaseOps; the browser never
// talks to an OCR or translation provider.
export type RenditionLanguage = components["schemas"]["RenditionCreateRequest"]["source_language"];

export type RenditionSummary = components["schemas"]["RenditionSummary"];

export type RenditionDetail = components["schemas"]["RenditionDetail"];

export type RenditionPage = components["schemas"]["RenditionPage"];

export type RenditionParagraph = components["schemas"]["RenditionParagraph"];

export type RenditionProviderReadiness = components["schemas"]["ProviderReadiness"];

export type RenditionMutationResponse = components["schemas"]["RenditionMutationResponse"];

export type AttachmentRenditionsResponse = components["schemas"]["AttachmentRenditionsResponse"];

export type MatterRenditionsResponse = components["schemas"]["MatterRenditionsResponse"];

export type RenditionReviewStatusInput =
  components["schemas"]["RenditionReviewRequest"]["review_status"];

function renditionsPath(matterId: string, attachmentId: string): string {
  return `/api/matters/${encodeURIComponent(matterId)}/attachments/${encodeURIComponent(
    attachmentId,
  )}/renditions`;
}

function renditionPath(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): string {
  return `${renditionsPath(input.matterId, input.attachmentId)}/${encodeURIComponent(
    input.renditionId,
  )}`;
}

export async function listMatterDocumentRenditions(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<MatterRenditionsResponse> {
  return apiGetRequest<MatterRenditionsResponse>(
    `/api/matters/${encodeURIComponent(matterId)}/document-renditions`, options,
  );
}

export async function listAttachmentRenditions(input: {
  matterId: string;
  attachmentId: string;
}, options?: EndpointRequestOptions): Promise<AttachmentRenditionsResponse> {
  return apiGetRequest<AttachmentRenditionsResponse>(
    renditionsPath(input.matterId, input.attachmentId), options,
  );
}

export async function createAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  sourceLanguage: RenditionLanguage;
  targetLanguage: RenditionLanguage | null;
}): Promise<RenditionMutationResponse> {
  const body: components["schemas"]["RenditionCreateRequest"] = {
    source_language: input.sourceLanguage,
    target_language: input.targetLanguage,
  };
  return apiRequest<RenditionMutationResponse>(
    renditionsPath(input.matterId, input.attachmentId),
    { method: "POST", body },
  );
}

export async function createRenditionTranslation(input: {
  matterId: string;
  attachmentId: string;
  ocrRenditionId: string;
  targetLanguage: RenditionLanguage;
}): Promise<RenditionMutationResponse> {
  const body: components["schemas"]["TranslationCreateRequest"] = {
    target_language: input.targetLanguage,
  };
  return apiRequest<RenditionMutationResponse>(
    `${renditionPath({ ...input, renditionId: input.ocrRenditionId })}/translations`,
    { method: "POST", body },
  );
}

export async function retryAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): Promise<RenditionMutationResponse> {
  return apiRequest<RenditionMutationResponse>(`${renditionPath(input)}/retry`, {
    method: "POST",
  });
}

export async function reviewAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
  reviewStatus: RenditionReviewStatusInput;
  note: string | null;
}): Promise<RenditionSummary> {
  const body: components["schemas"]["RenditionReviewRequest"] = {
    review_status: input.reviewStatus,
    note: input.note,
  };
  return apiRequest<RenditionSummary>(`${renditionPath(input)}/review`, {
    method: "POST",
    body,
  });
}

export async function fetchAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}, options?: EndpointRequestOptions): Promise<RenditionDetail> {
  return apiGetRequest<RenditionDetail>(renditionPath(input), options);
}

export function attachmentRenditionDownloadUrl(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
}): string {
  return `${API_BASE_URL}${renditionPath(input)}/download`;
}

/** Download the translated PDF through the authenticated CaseOps API. */
export async function downloadAttachmentRendition(input: {
  matterId: string;
  attachmentId: string;
  renditionId: string;
  fallbackName: string;
}): Promise<void> {
  const { blob, headers } = await apiDownloadRequest(`${renditionPath(input)}/download`);
  saveDownloadedBlob(blob, headers, input.fallbackName);
}

export type MatterAttachmentPreview = {
  attachment_id: string;
  filename: string;
  content_type: string;
  paragraphs: string[];
  table_rows: string[][];
};

export async function fetchMatterAttachmentPreview(input: {
  matterId: string;
  attachmentId: string;
}, options?: EndpointRequestOptions): Promise<MatterAttachmentPreview> {
  return apiGetRequest<MatterAttachmentPreview>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/preview`, options,
  );
}

export function matterAttachmentBulkDownloadUrl(input: {
  matterId: string;
  attachmentIds: string[];
}): string {
  const params = new URLSearchParams();
  for (const attachmentId of input.attachmentIds) {
    params.append("attachment_ids", attachmentId);
  }
  return `${API_BASE_URL}/api/matters/${input.matterId}/attachments/bulk-download?${params.toString()}`;
}

// Sprint Q10 — matter attachment annotations CRUD.
export interface MatterAttachmentAnnotationRecord {
  id: string;
  matter_attachment_id: string;
  kind: "highlight" | "note" | "flag";
  page: number;
  bbox?: number[] | null;
  quoted_text?: string | null;
  body?: string | null;
  color?: string | null;
}

export async function listMatterAttachmentAnnotations(input: {
  matterId: string;
  attachmentId: string;
}, options?: EndpointRequestOptions): Promise<MatterAttachmentAnnotationRecord[]> {
  const data = await apiGetRequest<{ annotations: MatterAttachmentAnnotationRecord[] }>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/annotations`, options,
  );
  return data.annotations;
}

export async function createMatterAttachmentAnnotation(input: {
  matterId: string;
  attachmentId: string;
  kind?: "highlight" | "note" | "flag";
  page: number;
  bbox?: number[];
  quotedText?: string;
  body?: string;
  color?: string;
}): Promise<MatterAttachmentAnnotationRecord> {
  const data = await apiRequest<MatterAttachmentAnnotationRecord>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/annotations`,
    {
      method: "POST",
      body: {
        kind: input.kind ?? "highlight",
        page: input.page,
        bbox: input.bbox,
        quoted_text: input.quotedText,
        body: input.body,
        color: input.color,
      },
    },
  );
  return data;
}

export async function deleteMatterAttachmentAnnotation(input: {
  matterId: string;
  attachmentId: string;
  annotationId: string;
}): Promise<void> {
  await apiRequest<void>(
    `/api/matters/${input.matterId}/attachments/${input.attachmentId}/annotations/${input.annotationId}`,
    { method: "DELETE" },
  );
}

export type MatterStatuteReferenceRecord = {
  id: string;
  matter_id: string;
  section_id: string;
  statute_id: string;
  statute_short_name: string;
  section_number: string;
  section_label: string | null;
  section_url: string | null;
  // The attached provision's own status; "repealed" is never current law.
  legal_status: string;
  relevance: "cited" | "opposing" | "context";
  notes: string | null;
  created_at: string;
};

export type MatterStatuteReferenceListResponse = {
  matter_id: string;
  references: MatterStatuteReferenceRecord[];
};

export async function listMatterStatuteReferences(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<MatterStatuteReferenceListResponse> {
  return apiGetRequest(`/api/matters/${matterId}/statute-references`, options);
}

export async function addMatterStatuteReference(
  matterId: string,
  payload: {
    section_id: string;
    relevance?: "cited" | "opposing" | "context";
    notes?: string;
  },
): Promise<MatterStatuteReferenceRecord> {
  // BUG-017 (Ram 2026-04-26 fix): pass the raw object — apiRequest's
  // serializer JSON.stringifies non-FormData bodies once. The earlier
  // `body: JSON.stringify(payload)` was double-encoding into a JSON
  // string, which FastAPI rejected with "Input should be a valid
  // dictionary or object" (422).
  return apiRequest(`/api/matters/${matterId}/statute-references`, {
    method: "POST",
    body: payload,
  });
}

export async function deleteMatterStatuteReference(
  matterId: string,
  referenceId: string,
): Promise<void> {
  await apiRequest(
    `/api/matters/${matterId}/statute-references/${referenceId}`,
    { method: "DELETE" },
  );
}

export async function setMatterRestrictedAccess(input: {
  matterId: string;
  restricted: boolean;
}): Promise<{ matter_id: string; restricted_access: boolean }> {
  return apiRequest<{ matter_id: string; restricted_access: boolean }>(
    `/api/matters/${input.matterId}/access/restricted`,
    { method: "POST", body: { restricted: input.restricted } },
  );
}

export async function grantMatterAccess(input: {
  matterId: string;
  membershipId: string;
  reason?: string | null;
}): Promise<{ id: string; matter_id: string; membership_id: string }> {
  return apiRequest<{ id: string; matter_id: string; membership_id: string }>(
    `/api/matters/${input.matterId}/access/grants`,
    {
      method: "POST",
      body: {
        membership_id: input.membershipId,
        access_level: "member",
        reason: input.reason ?? null,
      },
    },
  );
}

export async function revokeMatterAccess(input: {
  matterId: string;
  grantId: string;
}): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${input.matterId}/access/grants/${input.grantId}`,
    { method: "DELETE" },
  );
}

// Assign or detach a team on a matter. Pass null to detach. The
// backend PATCH endpoint distinguishes "leave unchanged" (omit) from
// "detach" (explicit null) — we always send the field so callers get
// the latter behaviour.
export async function assignMatterTeam(input: {
  matterId: string;
  teamId: string | null;
  expectedUpdatedAt: string;
}): Promise<Matter> {
  const data = await apiRequest<unknown>(`/api/matters/${input.matterId}`, {
    method: "PATCH",
    body: {
      team_id: input.teamId,
      expected_updated_at: input.expectedUpdatedAt,
    },
  });
  return matter.parse(data);
}

export async function downloadMatterImportTemplate(
  format: "csv" | "xlsx",
): Promise<Blob> {
  const response = await fetchBlobWithTimeout(
    `${API_BASE_URL}/api/matters/imports/template?format=${format}`,
    { method: "GET", credentials: "include" },
  );
  if (!response.ok) throw new Error(`Matter template download failed (${response.status}).`);
  return response.blob;
}

export async function previewMatterImport(file: File): Promise<MatterImportJob> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<MatterImportJob>("/api/matters/imports/preview", {
    method: "POST",
    body,
  });
}

export async function getMatterImport(jobId: string, options?: EndpointRequestOptions): Promise<MatterImportJob> {
  return apiGetRequest<MatterImportJob>(`/api/matters/imports/${jobId}`, options);
}

export async function listMatterImports(input?: {
  q?: string;
  status?: MatterImportJobStatus | "all";
  limit?: number;
}, options?: EndpointRequestOptions): Promise<MatterImportHistory> {
  const qs = new URLSearchParams();
  if (input?.q?.trim()) qs.set("q", input.q.trim());
  if (input?.status && input.status !== "all") qs.set("status", input.status);
  if (input?.limit) qs.set("limit", String(input.limit));
  return apiGetRequest<MatterImportHistory>(
    `/api/matters/imports/history${qs.toString() ? `?${qs.toString()}` : ""}`, options,
  );
}

export async function commitMatterImport(jobId: string): Promise<MatterImportCommitResult> {
  return apiRequest<MatterImportCommitResult>(`/api/matters/imports/${jobId}/commit`, {
    method: "POST",
  });
}

export async function cancelMatterImport(jobId: string): Promise<MatterImportJob> {
  return apiRequest<MatterImportJob>(`/api/matters/imports/${jobId}/cancel`, {
    method: "POST",
  });
}

export async function downloadMatterImportErrors(jobId: string): Promise<Blob> {
  const response = await fetchBlobWithTimeout(`${API_BASE_URL}/api/matters/imports/${jobId}/errors`, {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) throw new Error(`Matter error report download failed (${response.status}).`);
  return response.blob;
}

export async function createMatter(input: {
  title: string;
  matter_code: string;
  practice_area?: string;
  forum_level?: string;
  court_id?: string | null;
  client_name?: string;
  /** An existing active client to link as the primary client. */
  client_id?: string;
  opposing_party?: string;
  case_number?: string;
  temporary_e_case_number?: string;
  filing_date?: string | null;
  cnr_number?: string;
  description?: string;
  court_name?: string;
  court_forum_number?: string | null;
  item_number?: string | null;
  forum_catalog_entry_id?: string | null;
  forum_state?: string | null;
  forum_district?: string | null;
  forum_city?: string | null;
  forum_consumer_level?: string | null;
  judge_name?: string;
  next_hearing_on?: string | null;
  claim_amount_minor?: number | null;
  claim_currency?: string;
  claim_amount_notes?: string | null;
  status?: "intake" | "active" | "on_hold";
}): Promise<Matter> {
  const data = await apiRequest<unknown>("/api/matters/", {
    method: "POST",
    body: input,
  });
  return matter.parse(data);
}

export async function updateMatter(input: {
  matterId: string;
  expected_updated_at: string;
  title?: string;
  matter_code?: string;
  client_name?: string | null;
  opposing_party?: string | null;
  case_number?: string | null;
  temporary_e_case_number?: string | null;
  filing_date?: string | null;
  cnr_number?: string | null;
  practice_area?: string;
  forum_level?: string | null;
  court_id?: string | null;
  court_name?: string | null;
  court_forum_number?: string | null;
  item_number?: string | null;
  forum_catalog_entry_id?: string | null;
  forum_state?: string | null;
  forum_district?: string | null;
  forum_city?: string | null;
  forum_consumer_level?: string | null;
  judge_name?: string | null;
  description?: string | null;
  next_hearing_on?: string | null;
  claim_amount_minor?: number | null;
  claim_currency?: string | null;
  claim_amount_notes?: string | null;
  /** Null clears it; omitted leaves it unchanged. */
  responsible_lawyer_membership_id?: string | null;
  status?: "intake" | "active" | "on_hold";
}): Promise<Matter> {
  const { matterId, ...body } = input;
  const data = await apiRequest<unknown>(`/api/matters/${matterId}`, {
    method: "PATCH",
    body,
  });
  return matter.parse(data);
}

/**
 * Terminal matter lifecycle changes intentionally use a separate endpoint.
 * A generic metadata edit must never be able to dispose or reopen a matter.
 * Both the observed status and timestamp are submitted so a stale browser tab
 * cannot overwrite a more recent lifecycle decision.
 */
export async function transitionMatterStatus(input: {
  matterId: string;
  to_status: "disposed" | "intake";
  expected_from_status: "intake" | "active" | "on_hold" | "disposed";
  expected_updated_at: string;
  reason: string;
}): Promise<Matter> {
  const { matterId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/lifecycle/status`,
    { method: "PATCH", body },
  );
  return matter.parse(data);
}

export async function fetchMatterCompliance(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<MatterComplianceListResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/compliance`, options,
  );
  return matterComplianceListResponse.parse(data);
}

export async function updateMatterComplianceItem(input: {
  matterId: string;
  itemId: string;
  action: "confirm" | "reject" | "waive" | "complete";
  description?: string | null;
  responsible_party?: string | null;
  due_on?: string | null;
  timeline_text?: string | null;
  filing_requirement?: string | null;
  court_direction?: string | null;
  next_action?: string | null;
  reason?: string | null;
}): Promise<MatterComplianceListResponse> {
  const { matterId, itemId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/compliance/${itemId}`,
    { method: "PATCH", body },
  );
  return matterComplianceListResponse.parse(data);
}

export async function retryMatterOrderCompliance(input: {
  matterId: string;
  orderId: string;
}): Promise<unknown> {
  return apiRequest<unknown>(
    `/api/matters/${input.matterId}/court-orders/${input.orderId}/compliance/retry`,
    { method: "POST", body: {} },
  );
}

export async function fetchNextHearingHistory(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<NextHearingHistoryResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/next-hearing/history`, options,
  );
  return nextHearingHistoryResponse.parse(data);
}

export async function decideNextHearingSuggestion(input: {
  matterId: string;
  suggestionId: string;
  action: "accept" | "reject";
}): Promise<NextHearingHistoryResponse> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/next-hearing/suggestions/${input.suggestionId}`,
    { method: "POST", body: { action: input.action } },
  );
  return nextHearingHistoryResponse.parse(data);
}

export type CauseListPreviewInput = {
  date?: string | null;
  date_from?: string | null;
  date_to?: string | null;
  court?: string | null;
  forum_category?: string | null;
  forum_state?: string | null;
  forum_catalog_entry_id?: string | null;
  court_id?: string | null;
  lawyer_membership_id?: string | null;
  practice_area?: string | null;
  matter_status?: string | null;
  include_disposed?: boolean;
  source?: "hearings" | "cause_list_entries" | "both";
  sort?: "hearing_date" | "court" | "lawyer" | "serial";
  overrides?: CauseListRowOverride[];
};

/** BUG-004 / REQ-002: per-row cause list overrides (Court number, Item number, Lawyer, Hearing notes). */
export type CauseListRowOverride = {
  source: "hearings" | "cause_list_entries";
  source_ref: string;
  court_item?: string | null;
  court_number?: string | null;
  item_number?: string | null;
  lawyers_appearing?: string | null;
  hearing_notes?: string | null;
};

export type CauseListRowNoteUpdateInput = {
  source: "hearings" | "cause_list_entries";
  source_ref: string;
  court_number?: string | null;
  item_number?: string | null;
  hearing_notes?: string | null;
  clear_hearing_notes?: boolean;
};

export type CauseListRowNoteUpdateResponse = {
  source: "hearings" | "cause_list_entries";
  source_ref: string;
  court_number: string | null;
  item_number: string | null;
  hearing_notes: string | null;
  saved: boolean;
};

export async function previewCauseList(
  input: CauseListPreviewInput,
): Promise<CauseListPreviewResponse> {
  const data = await apiRequest<unknown>("/api/cause-lists/preview", {
    method: "POST",
    body: input,
  });
  return causeListPreviewResponse.parse(data);
}

export async function saveCauseListRowNotes(
  input: CauseListRowNoteUpdateInput,
): Promise<CauseListRowNoteUpdateResponse> {
  return apiRequest<CauseListRowNoteUpdateResponse>("/api/cause-lists/rows", {
    method: "PATCH",
    body: input,
  });
}

export async function downloadCauseListPdf(input: CauseListPreviewInput): Promise<void> {
  await downloadApiFileWithPost("/api/cause-lists/download", input, "cause-list.pdf");
}

export type MatterEcourtsLookupInput = {
  cnr_number?: string | null;
  case_number?: string | null;
  court_name?: string | null;
  court_code?: string | null;
  party_name?: string | null;
};

export type MatterEcourtsLookupResponse = {
  found: boolean;
  source:
    | "ecourts_provider"
    | "tracked_case_cache"
    | "official_cause_list"
    | "authority_catalog"
    | "unavailable";
  provider_status: string;
  message: string | null;
  title: string | null;
  judge_name: string | null;
  client_name: string | null;
  opposing_party: string | null;
  court_name: string | null;
  court_forum_number: string | null;
  item_number: string | null;
  practice_area: string | null;
  next_hearing_on: string | null;
  cnr_number: string | null;
  case_number: string | null;
  filing_number: string | null;
  filing_date: string | null;
};

export async function lookupMatterDetailsFromEcourts(
  input: MatterEcourtsLookupInput,
): Promise<MatterEcourtsLookupResponse> {
  return apiRequest<MatterEcourtsLookupResponse>("/api/case-tracking/lookup-matter-details", {
    method: "POST",
    body: input,
  });
}

export type MatterCourtCard = {
  id: string;
  title: string;
  court_name: string | null;
  forum_level: string | null;
  practice_area: string | null;
  position: number;
  pending_count: number;
  disposed_count: number;
  intake_count: number;
  total_count: number;
  created_at: string;
  updated_at: string;
};

export type MatterCourtCardListResponse = {
  cards: MatterCourtCard[];
  available_courts: string[];
};

export type MatterCourtCardCreateInput = {
  title: string;
  court_name?: string | null;
  forum_level?: "lower_court" | "high_court" | "supreme_court" | "tribunal" | "arbitration" | "advisory" | null;
  practice_area?: string | null;
};

export async function fetchMatterCourtCards(
  options?: EndpointRequestOptions,
): Promise<MatterCourtCardListResponse> {
  return apiGetRequest<MatterCourtCardListResponse>("/api/matters/court-cards", options);
}

export async function createMatterCourtCard(
  input: MatterCourtCardCreateInput,
): Promise<MatterCourtCard> {
  return apiRequest<MatterCourtCard>("/api/matters/court-cards", {
    method: "POST",
    body: input,
  });
}

export async function updateMatterCourtCard(
  cardId: string,
  input: Partial<MatterCourtCardCreateInput> & { position?: number },
): Promise<MatterCourtCard> {
  return apiRequest<MatterCourtCard>(`/api/matters/court-cards/${encodeURIComponent(cardId)}`, {
    method: "PATCH",
    body: input,
  });
}

export async function deleteMatterCourtCard(cardId: string): Promise<void> {
  await apiRequest<void>(`/api/matters/court-cards/${encodeURIComponent(cardId)}`, {
    method: "DELETE",
  });
}

export type WorkspaceActiveAlert = {
  id: string;
  alert_type:
    | "new_order"
    | "hearing_update"
    | "related_matter"
    | "court_update"
    | "hearing_suggestion"
    | "status_changed"
    | "cause_list_update"
    | "new_notice"
    | "new_related_case";
  severity: "high" | "medium" | "info";
  title: string;
  summary: string;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  court_name: string | null;
  forum_state?: string | null;
  case_number?: string | null;
  cnr_number: string | null;
  matched_party?: string | null;
  match_confidence?: "confirmed" | "possible";
  match_reason?: string | null;
  source: "ecourts" | "workspace" | "court_order" | "official_cause_list";
  source_name?: string | null;
  source_url?: string | null;
  order_pdf_url?: string | null;
  occurred_at: string;
  last_checked_at?: string | null;
  is_read?: boolean;
  acknowledged_at?: string | null;
  dismissed_at?: string | null;
  is_muted?: boolean;
  href: string;
};

export type WorkspaceActiveAlertsResponse = {
  alerts: WorkspaceActiveAlert[];
  tracked_matter_count: number;
  ecourts_sync_enabled: boolean;
  unread_count?: number;
  filtered_unread_count?: number;
  total_count?: number;
  offset?: number;
  limit?: number;
  has_more?: boolean;
  last_checked_at?: string | null;
  source_status_note?: string | null;
};

export type WorkspaceActiveAlertsFilter = {
  limit?: number;
  offset?: number;
  q?: string;
  court?: string;
  state?: string;
  event_type?: string;
  matter_id?: string;
  date_from?: string;
  date_to?: string;
  read_state?: "all" | "unread" | "read" | "acknowledged";
  include_dismissed?: boolean;
};

export async function fetchWorkspaceActiveAlerts(
  limitOrFilters: number | WorkspaceActiveAlertsFilter = 20,
  options?: EndpointRequestOptions,
): Promise<WorkspaceActiveAlertsResponse> {
  const filters: WorkspaceActiveAlertsFilter =
    typeof limitOrFilters === "number" ? { limit: limitOrFilters } : limitOrFilters;
  const sp = new URLSearchParams();
  sp.set("limit", String(filters.limit ?? 20));
  if (typeof filters.offset === "number" && filters.offset > 0) {
    sp.set("offset", String(filters.offset));
  }
  if (filters.q?.trim()) sp.set("q", filters.q.trim());
  if (filters.court?.trim()) sp.set("court", filters.court.trim());
  if (filters.state?.trim()) sp.set("state", filters.state.trim());
  if (filters.event_type?.trim()) sp.set("event_type", filters.event_type.trim());
  if (filters.matter_id?.trim()) sp.set("matter_id", filters.matter_id.trim());
  if (filters.date_from?.trim()) sp.set("date_from", filters.date_from.trim());
  if (filters.date_to?.trim()) sp.set("date_to", filters.date_to.trim());
  if (filters.read_state && filters.read_state !== "all") sp.set("read_state", filters.read_state);
  if (filters.include_dismissed) sp.set("include_dismissed", "true");
  return apiGetRequest<WorkspaceActiveAlertsResponse>(
    `/api/matters/active-alerts?${sp.toString()}`,
    options,
  );
}

export type RelatedWorkspaceMatter = {
  matter_id: string;
  matter_code: string;
  title: string;
  status: string;
  court_name: string | null;
  case_number: string | null;
  cnr_number: string | null;
  client_name: string | null;
  opposing_party: string | null;
  next_hearing_on: string | null;
  match_reason: string;
};

export type RelatedTrackedCase = {
  tracked_case_id: string;
  case_title: string;
  case_number: string | null;
  cnr_number: string | null;
  court_name: string | null;
  current_status: string | null;
  next_hearing_on: string | null;
  linked_matter_id: string | null;
  provider: string;
};

export type RelatedIndianCourtRecord = {
  authority_id: string | null;
  title: string;
  court_name: string;
  forum_level: string | null;
  state?: string | null;
  bench_name?: string | null;
  case_type?: string | null;
  case_number: string | null;
  case_year?: number | null;
  filing_number?: string | null;
  cnr_number?: string | null;
  petitioner?: string | null;
  respondent?: string | null;
  status?: string | null;
  filing_date?: string | null;
  next_hearing_on?: string | null;
  last_order_date?: string | null;
  judge_name?: string | null;
  courtroom?: string | null;
  citation: string | null;
  decision_date: string | null;
  source: string;
  source_url?: string | null;
  retrieved_at?: string | null;
  summary: string | null;
  href: string | null;
  existing_matter_id?: string | null;
  existing_matter_code?: string | null;
  is_duplicate_in_workspace?: boolean;
};

export type RelatedMattersSearchResponse = {
  query: string;
  workspace_matters: RelatedWorkspaceMatter[];
  tracked_cases: RelatedTrackedCase[];
  indian_court_records: RelatedIndianCourtRecord[];
  ecourts_live_status: "available" | "provider_not_configured" | "unavailable";
  ecourts_portal_note: string;
  connector_name?: string | null;
  requires_manual_portal?: boolean;
  official_portal_url?: string | null;
  last_checked_at?: string | null;
};

export type RelatedMattersSearchParams = {
  q?: string;
  limit?: number;
  forum_hierarchy?: string;
  state?: string;
  court_name?: string;
  bench_name?: string;
  case_type?: string;
  case_number?: string;
  case_year?: number | null;
  cnr_number?: string;
  party_name?: string;
  advocate_name?: string;
  status_filter?: string;
};

export async function searchRelatedMattersAcrossIndia(
  queryOrParams: string | RelatedMattersSearchParams,
  limit = 20,
  options?: EndpointRequestOptions,
): Promise<RelatedMattersSearchResponse> {
  const params: RelatedMattersSearchParams =
    typeof queryOrParams === "string" ? { q: queryOrParams, limit } : queryOrParams;
  const sp = new URLSearchParams();
  if (params.q?.trim()) sp.set("q", params.q.trim());
  sp.set("limit", String(params.limit ?? limit));
  if (params.forum_hierarchy?.trim()) sp.set("forum_hierarchy", params.forum_hierarchy.trim());
  if (params.state?.trim()) sp.set("state", params.state.trim());
  if (params.court_name?.trim()) sp.set("court_name", params.court_name.trim());
  if (params.bench_name?.trim()) sp.set("bench_name", params.bench_name.trim());
  if (params.case_type?.trim()) sp.set("case_type", params.case_type.trim());
  if (params.case_number?.trim()) sp.set("case_number", params.case_number.trim());
  if (params.case_year) sp.set("case_year", String(params.case_year));
  if (params.cnr_number?.trim()) sp.set("cnr_number", params.cnr_number.trim());
  if (params.party_name?.trim()) sp.set("party_name", params.party_name.trim());
  if (params.advocate_name?.trim()) sp.set("advocate_name", params.advocate_name.trim());
  if (params.status_filter?.trim()) sp.set("status_filter", params.status_filter.trim());
  return apiGetRequest<RelatedMattersSearchResponse>(
    `/api/matters/related-search?${sp.toString()}`,
    options,
  );
}

export type CourtVcDirectoryItem = {
  id: string;
  court_name: string;
  platform: string;
  url: string;
  notes: string;
  source_name?: string;
  source_url?: string | null;
  is_portal_only?: boolean;
  verification_status?: string;
};

export type CourtVcDirectoryResponse = {
  entries: CourtVcDirectoryItem[];
  suggested_url: string | null;
};

export async function fetchCourtVcDirectory(
  court?: string | null,
  options?: EndpointRequestOptions,
): Promise<CourtVcDirectoryResponse> {
  const suffix = court?.trim() ? `?court=${encodeURIComponent(court.trim())}` : "";
  return apiGetRequest<CourtVcDirectoryResponse>(`/api/matters/vc-directory${suffix}`, options);
}

