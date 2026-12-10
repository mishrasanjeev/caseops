import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { outlookBulkSyncResponse, type OutlookBulkSyncResponse } from "./schemas-admin";
import { calendarConnectionListResponse, type CalendarConnectionListResponse, calendarConnectionRecord, type CalendarConnectionRecord, calendarConnectionStartResponse, type CalendarEventKind, calendarEventListResponse, type CalendarEventListResponse, calendarEventSyncResponse, type CalendarEventSyncResponse, calendarProviderEventCandidateListResponse, type CalendarProviderEventCandidateListResponse, calendarProviderEventCandidateRecord, type CalendarProviderEventCandidateRecord, calendarSummaryResponse, type CalendarSummaryResponse, calendarSyncStatusResponse, type CalendarSyncStatusResponse } from "./schemas-calendar";
import { driveCandidateListResponse, type DriveCandidateListResponse, driveCandidateSyncResponse, type DriveCandidateSyncResponse, driveSyncControlRecord, type DriveSyncControlRecord, googleDriveConnectionRecord, type GoogleDriveConnectionRecord, googleDriveConnectionStartResponse, type GoogleDriveConnectionStartResponse, googleDriveFileListResponse, type GoogleDriveFileListResponse, googleDriveStatusResponse, type GoogleDriveStatusResponse, mailboxConnectionRecord, type MailboxConnectionRecord, mailboxConnectionStartResponse, type MailboxConnectionStartResponse, mailboxImportResponse, type MailboxImportResponse, mailboxMessageReviewResponse, type MailboxMessageReviewResponse, mailboxStatusResponse, type MailboxStatusResponse, mailboxWatchResponse, type MailboxWatchResponse } from "./schemas-comms";

// Phase B / J08 / M08 — unified calendar feed across hearings,
// tasks, and matter_deadlines.
export async function fetchCalendarEvents(input: {
  from: string; // ISO yyyy-mm-dd
  to: string;   // ISO yyyy-mm-dd
  kinds?: CalendarEventKind[];
}, options?: EndpointRequestOptions): Promise<CalendarEventListResponse> {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  for (const k of input.kinds ?? []) params.append("kinds", k);
  const data = await apiGetRequest<unknown>(
    `/api/calendar/events?${params.toString()}`, options,
  );
  return calendarEventListResponse.parse(data);
}

/** Per-day open-item counts for up to one year (the Year view). */
export async function fetchCalendarSummary(input: {
  from: string; // ISO yyyy-mm-dd
  to: string;   // ISO yyyy-mm-dd
}, options?: EndpointRequestOptions): Promise<CalendarSummaryResponse> {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  const data = await apiGetRequest<unknown>(
    `/api/calendar/summary?${params.toString()}`, options,
  );
  return calendarSummaryResponse.parse(data);
}

// Phase B / J12 / M11 — communications log endpoints.
export async function listCalendarConnections(options?: EndpointRequestOptions): Promise<CalendarConnectionListResponse> {
  const data = await apiGetRequest<unknown>("/api/calendar/connections", options);
  return calendarConnectionListResponse.parse(data);
}

export async function startOutlookCalendarConnection(): Promise<{
  provider: "outlook";
  provider_available: boolean;
  auth_url?: string | null;
  unavailable_reason?: string | null;
}> {
  const data = await apiRequest<unknown>(
    "/api/calendar/connections/outlook/start",
    { method: "POST", body: {} },
  );
  const parsed = calendarConnectionStartResponse.parse(data);
  if (parsed.provider !== "outlook") {
    throw new Error("Unexpected calendar provider returned for Outlook OAuth.");
  }
  return { ...parsed, provider: "outlook" };
}

export async function startGoogleCalendarConnection(): Promise<{
  provider: "google_calendar";
  provider_available: boolean;
  auth_url?: string | null;
  unavailable_reason?: string | null;
}> {
  const data = await apiRequest<unknown>(
    "/api/calendar/connections/google-calendar/start",
    { method: "POST", body: {} },
  );
  const parsed = calendarConnectionStartResponse.parse(data);
  if (parsed.provider !== "google_calendar") {
    throw new Error("Unexpected calendar provider returned for Google OAuth.");
  }
  return { ...parsed, provider: "google_calendar" };
}

export async function revokeCalendarConnection(
  connectionId: string,
): Promise<CalendarConnectionRecord> {
  const data = await apiRequest<unknown>(
    `/api/calendar/connections/${connectionId}`,
    { method: "DELETE" },
  );
  return calendarConnectionRecord.parse(data);
}

export async function syncHearingToOutlook(
  hearingId: string,
): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/hearings/${hearingId}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function syncHearingToGoogleCalendar(
  hearingId: string,
): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/google-calendar/hearings/${hearingId}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function fetchGmailMailboxStatus(options?: EndpointRequestOptions): Promise<MailboxStatusResponse> {
  const data = await apiGetRequest<unknown>("/api/mailbox/gmail/status", options);
  return mailboxStatusResponse.parse(data);
}

export async function startGmailMailboxConnection(): Promise<MailboxConnectionStartResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/start", {
    method: "POST",
    body: {},
  });
  return mailboxConnectionStartResponse.parse(data);
}

export async function revokeGmailMailboxConnection(
  connectionId: string,
): Promise<MailboxConnectionRecord> {
  const data = await apiRequest<unknown>(
    `/api/mailbox/connections/${connectionId}`,
    { method: "DELETE" },
  );
  return mailboxConnectionRecord.parse(data);
}

export async function importRecentGmailMessages(input?: {
  limit?: number;
}): Promise<MailboxImportResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/import", {
    method: "POST",
    body: { limit: input?.limit ?? 25 },
  });
  return mailboxImportResponse.parse(data);
}

export async function fetchMailboxImports(input?: {
  provider?: "gmail" | "outlook_mail";
  matterId?: string | null;
  status?: string | null;
  q?: string | null;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<MailboxImportResponse> {
  const qs = new URLSearchParams();
  if (input?.provider) qs.set("provider", input.provider);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  if (input?.q) qs.set("q", input.q);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiGetRequest<unknown>(`/api/mailbox/imports?${qs.toString()}`, options);
  return mailboxImportResponse.parse(data);
}

export async function reviewMailboxImport(input: {
  importId: string;
  action:
    | "link_metadata"
    | "create_note"
    | "create_task"
    | "request_content_import"
    | "ignore";
  matterId?: string | null;
  noteBody?: string | null;
  taskTitle?: string | null;
  taskDescription?: string | null;
}): Promise<MailboxMessageReviewResponse> {
  const data = await apiRequest<unknown>(
    `/api/mailbox/imports/${input.importId}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        matter_id: input.matterId ?? null,
        note_body: input.noteBody ?? null,
        task_title: input.taskTitle ?? null,
        task_description: input.taskDescription ?? null,
      },
    },
  );
  return mailboxMessageReviewResponse.parse(data);
}

export async function startGmailWatch(): Promise<MailboxWatchResponse> {
  const data = await apiRequest<unknown>("/api/mailbox/gmail/watch", {
    method: "POST",
    body: {},
  });
  return mailboxWatchResponse.parse(data);
}

export async function fetchGoogleDriveStatus(options?: EndpointRequestOptions): Promise<GoogleDriveStatusResponse> {
  const data = await apiGetRequest<unknown>("/api/drive/google/status", options);
  return googleDriveStatusResponse.parse(data);
}

export async function startGoogleDriveConnection(): Promise<GoogleDriveConnectionStartResponse> {
  const data = await apiRequest<unknown>("/api/drive/google/start", {
    method: "POST",
    body: {},
  });
  return googleDriveConnectionStartResponse.parse(data);
}

export async function revokeGoogleDriveConnection(
  connectionId: string,
): Promise<GoogleDriveConnectionRecord> {
  const data = await apiRequest<unknown>(
    `/api/drive/connections/${connectionId}`,
    { method: "DELETE" },
  );
  return googleDriveConnectionRecord.parse(data);
}

export async function listGoogleDriveFiles(input?: {
  limit?: number;
}, options?: EndpointRequestOptions): Promise<GoogleDriveFileListResponse> {
  const qs = new URLSearchParams();
  qs.set("limit", String(input?.limit ?? 10));
  const data = await apiGetRequest<unknown>(
    `/api/drive/google/files?${qs.toString()}`, options,
  );
  return googleDriveFileListResponse.parse(data);
}

export async function fetchGoogleDriveControls(options?: EndpointRequestOptions): Promise<DriveSyncControlRecord> {
  const data = await apiGetRequest<unknown>("/api/drive/google/controls", options);
  return driveSyncControlRecord.parse(data);
}

export async function updateGoogleDriveControls(input: {
  allowedFolders?: string[];
  blockedFolders?: string[];
  maxFileSizeBytes?: number;
  allowedMimeTypes?: string[];
  mode?: "auto_suggest" | "review_import";
  autoImportEnabled?: boolean;
}): Promise<DriveSyncControlRecord> {
  const data = await apiRequest<unknown>("/api/drive/google/controls", {
    method: "PATCH",
    body: {
      allowed_folders: input.allowedFolders,
      blocked_folders: input.blockedFolders,
      max_file_size_bytes: input.maxFileSizeBytes,
      allowed_mime_types: input.allowedMimeTypes,
      mode: input.mode,
      auto_import_enabled: input.autoImportEnabled,
    },
  });
  return driveSyncControlRecord.parse(data);
}

export async function syncGoogleDriveCandidates(input?: {
  limit?: number;
}): Promise<DriveCandidateSyncResponse> {
  const data = await apiRequest<unknown>("/api/drive/google/candidates/sync", {
    method: "POST",
    body: { limit: input?.limit ?? 25 },
  });
  return driveCandidateSyncResponse.parse(data);
}

export async function fetchDriveCandidates(input?: {
  provider?: "google_drive" | "onedrive_sharepoint";
  matterId?: string | null;
  status?: string | null;
  q?: string | null;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<DriveCandidateListResponse> {
  const qs = new URLSearchParams();
  if (input?.provider) qs.set("provider", input.provider);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  if (input?.q) qs.set("q", input.q);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiGetRequest<unknown>(`/api/drive/candidates?${qs.toString()}`, options);
  return driveCandidateListResponse.parse(data);
}

export async function reviewDriveCandidate(input: {
  candidateId: string;
  action: "link_metadata" | "import_file" | "ignore" | "retry";
  matterId?: string | null;
}): Promise<DriveCandidateSyncResponse["candidates"][number]> {
  const data = await apiRequest<unknown>(
    `/api/drive/candidates/${input.candidateId}`,
    {
      method: "PATCH",
      body: { action: input.action, matter_id: input.matterId ?? null },
    },
  );
  return driveCandidateSyncResponse.shape.candidates.element.parse(
    (data as { candidate?: unknown }).candidate,
  );
}

export async function fetchCalendarSyncStatus(options?: EndpointRequestOptions): Promise<CalendarSyncStatusResponse> {
  const data = await apiGetRequest<unknown>("/api/calendar/sync-status", options);
  return calendarSyncStatusResponse.parse(data);
}

export async function fetchCalendarProviderEventCandidates(input?: {
  provider?: "outlook" | "google_calendar";
  matterId?: string | null;
  status?: string | null;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<CalendarProviderEventCandidateListResponse> {
  const qs = new URLSearchParams();
  if (input?.provider) qs.set("provider", input.provider);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiGetRequest<unknown>(
    `/api/calendar/provider-event-candidates?${qs.toString()}`, options,
  );
  return calendarProviderEventCandidateListResponse.parse(data);
}

export async function reviewCalendarProviderEventCandidate(input: {
  candidateId: string;
  action: "accept" | "reject" | "ignore";
  matterId?: string | null;
  forceOverwriteLocked?: boolean;
}): Promise<CalendarProviderEventCandidateRecord> {
  const data = await apiRequest<unknown>(
    `/api/calendar/provider-event-candidates/${input.candidateId}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        matter_id: input.matterId ?? null,
        force_overwrite_locked: input.forceOverwriteLocked ?? false,
      },
    },
  );
  return calendarProviderEventCandidateRecord.parse(
    (data as { candidate?: unknown }).candidate,
  );
}

export async function syncOutlookVisibleRange(input: {
  from: string;
  to: string;
  matterId?: string | null;
  sourceTypes?: Array<"matter_hearing" | "matter_deadline" | "matter_task">;
  limit?: number;
}): Promise<OutlookBulkSyncResponse> {
  const body: Record<string, unknown> = {
    from: input.from,
    to: input.to,
  };
  if (input.matterId) body.matter_id = input.matterId;
  if (input.sourceTypes) body.source_types = input.sourceTypes;
  if (typeof input.limit === "number") body.limit = input.limit;
  const data = await apiRequest<unknown>("/api/calendar/sync/outlook", {
    method: "POST",
    body,
  });
  return outlookBulkSyncResponse.parse(data);
}

export async function syncGoogleCalendarVisibleRange(input: {
  from: string;
  to: string;
  matterId?: string | null;
  sourceTypes?: Array<"matter_hearing" | "matter_task" | "matter_deadline">;
  limit?: number;
}): Promise<OutlookBulkSyncResponse> {
  const data = await apiRequest<unknown>("/api/calendar/sync/google-calendar", {
    method: "POST",
    body: {
      from: input.from,
      to: input.to,
      matter_id: input.matterId ?? null,
      source_types: input.sourceTypes ?? [
        "matter_hearing",
        "matter_task",
        "matter_deadline",
      ],
      limit: input.limit ?? 100,
    },
  });
  return outlookBulkSyncResponse.parse(data);
}

export type EmailInvitationCandidateStatus =
  | "needs_review"
  | "approved_created"
  | "rejected"
  | "duplicate_skipped";

export type EmailInvitationCandidateRecord = {
  id: string;
  company_id: string;
  matter_id: string;
  matter_title: string;
  matter_code: string;
  communication_id: string;
  thread_key: string | null;
  status: EmailInvitationCandidateStatus;
  detected_title: string;
  detected_start_at: string;
  detected_end_at: string | null;
  detected_location: string | null;
  source_preview: string | null;
  confidence_band: "high" | "medium" | "low";
  duplicate_of_candidate_id: string | null;
  created_deadline_id: string | null;
  reviewed_by_membership_id: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailInvitationCandidateListResponse = {
  candidates: EmailInvitationCandidateRecord[];
  pending_count: number;
  duplicate_count: number;
};

export type EmailInvitationCandidateExtractResponse = {
  examined_count: number;
  created_count: number;
  duplicate_count: number;
  candidates: EmailInvitationCandidateRecord[];
};

export async function listEmailInvitationCandidates(input?: {
  status?: EmailInvitationCandidateStatus;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<EmailInvitationCandidateListResponse> {
  const qs = new URLSearchParams();
  if (input?.status) qs.set("status", input.status);
  if (typeof input?.limit === "number") qs.set("limit", String(input.limit));
  return apiGetRequest(
    `/api/calendar/email-invitation-candidates${qs.toString() ? `?${qs.toString()}` : ""}`, options,
  );
}

export async function extractEmailInvitationCandidates(input?: {
  limit?: number;
}): Promise<EmailInvitationCandidateExtractResponse> {
  const body: Record<string, unknown> = {};
  if (typeof input?.limit === "number") body.limit = input.limit;
  return apiRequest("/api/calendar/email-invitation-candidates/extract", {
    method: "POST",
    body,
  });
}

export async function reviewEmailInvitationCandidate(input: {
  candidateId: string;
  action: "approve" | "reject";
}): Promise<EmailInvitationCandidateRecord> {
  return apiRequest(
    `/api/calendar/email-invitation-candidates/${encodeURIComponent(input.candidateId)}`,
    { method: "PATCH", body: { action: input.action } },
  );
}
