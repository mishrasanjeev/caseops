import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { outlookBulkSyncResponse, type OutlookBulkSyncResponse } from "./schemas-admin";
import {
  calendarAvailabilityResponse,
  type CalendarAvailabilityResponse,
  calendarConnectionListResponse,
  type CalendarConnectionListResponse,
  calendarConnectionRecord,
  type CalendarConnectionRecord,
  calendarConnectionStartResponse,
  calendarDailyBriefingResponse,
  type CalendarDailyBriefingResponse,
  calendarDateSuggestionExtractResponse,
  type CalendarDateSuggestionExtractResponse,
  calendarDateSuggestionListResponse,
  type CalendarDateSuggestionListResponse,
  calendarDateSuggestionReviewResponse,
  type CalendarDateSuggestionReviewResponse,
  type CalendarDateSuggestionSource,
  calendarEventDetailResponse,
  type CalendarEventDetailResponse,
  type CalendarEventDisplayType,
  type CalendarEventKind,
  calendarEventListResponse,
  type CalendarEventListResponse,
  calendarEventSyncResponse,
  type CalendarEventSyncResponse,
  calendarProviderEventCandidateListResponse,
  type CalendarProviderEventCandidateListResponse,
  calendarProviderEventCandidateRecord,
  type CalendarProviderEventCandidateRecord,
  type CalendarQuickView,
  calendarSummaryResponse,
  type CalendarSummaryResponse,
  calendarSyncPreviewResponse,
  type CalendarSyncPreviewResponse,
  calendarSyncStatusResponse,
  type CalendarSyncStatusResponse,
} from "./schemas-calendar";
import { driveCandidateListResponse, type DriveCandidateListResponse, driveCandidateSyncResponse, type DriveCandidateSyncResponse, driveSyncControlRecord, type DriveSyncControlRecord, googleDriveConnectionRecord, type GoogleDriveConnectionRecord, googleDriveConnectionStartResponse, type GoogleDriveConnectionStartResponse, googleDriveFileListResponse, type GoogleDriveFileListResponse, googleDriveStatusResponse, type GoogleDriveStatusResponse, mailboxConnectionRecord, type MailboxConnectionRecord, mailboxConnectionStartResponse, type MailboxConnectionStartResponse, mailboxImportResponse, type MailboxImportResponse, mailboxMessageReviewResponse, type MailboxMessageReviewResponse, mailboxStatusResponse, type MailboxStatusResponse, mailboxWatchResponse, type MailboxWatchResponse } from "./schemas-comms";

// Phase B / J08 / M08 — unified calendar feed across hearings,
// tasks, and matter_deadlines.
export async function fetchCalendarEvents(input: {
  from: string; // ISO yyyy-mm-dd
  to: string;   // ISO yyyy-mm-dd
  kinds?: CalendarEventKind[];
  displayTypes?: CalendarEventDisplayType[];
  matterId?: string | null;
  clientQ?: string | null;
  courtQ?: string | null;
  assigneeMembershipId?: string | null;
  status?: string | null;
  priority?: string | null;
  quickView?: CalendarQuickView | null;
  includeCompleted?: boolean;
}, options?: EndpointRequestOptions): Promise<CalendarEventListResponse> {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  for (const k of input.kinds ?? []) params.append("kinds", k);
  for (const dt of input.displayTypes ?? []) params.append("display_types", dt);
  if (input.matterId) params.set("matter_id", input.matterId);
  if (input.clientQ) params.set("client_q", input.clientQ);
  if (input.courtQ) params.set("court_q", input.courtQ);
  if (input.assigneeMembershipId) params.set("assignee_membership_id", input.assigneeMembershipId);
  if (input.status) params.set("status", input.status);
  if (input.priority) params.set("priority", input.priority);
  if (input.quickView) params.set("quick_view", input.quickView);
  if (input.includeCompleted) params.set("include_completed", "true");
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

export async function fetchCalendarEventDetail(
  eventId: string,
  options?: EndpointRequestOptions,
): Promise<CalendarEventDetailResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/calendar/events/${encodeURIComponent(eventId)}/detail`,
    options,
  );
  return calendarEventDetailResponse.parse(data);
}

export async function updateCalendarEvent(input: {
  eventId: string;
  occurs_on?: string | null;
  hearing_time?: string | null;
  time_status?: "exact" | "session" | "time_not_published" | null;
  session_label?: string | null;
  assignee_membership_id?: string | null;
  clear_assignee?: boolean;
  status?: string | null;
  priority?: "low" | "medium" | "high" | "urgent" | null;
  notes?: string | null;
  reason?: string | null;
}): Promise<CalendarEventDetailResponse> {
  const { eventId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/calendar/events/${encodeURIComponent(eventId)}`,
    { method: "PATCH", body },
  );
  return calendarEventDetailResponse.parse(data);
}

export async function listCalendarDateSuggestions(
  input?: {
    sourceKind?: CalendarDateSuggestionSource | null;
    matterId?: string | null;
    status?: "review_required" | "all";
    limit?: number;
  },
  options?: EndpointRequestOptions,
): Promise<CalendarDateSuggestionListResponse> {
  const qs = new URLSearchParams();
  if (input?.sourceKind) qs.set("source_kind", input.sourceKind);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  if (input?.status) qs.set("status", input.status);
  if (typeof input?.limit === "number") qs.set("limit", String(input.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const data = await apiGetRequest<unknown>(
    `/api/calendar/date-suggestions${suffix}`,
    options,
  );
  return calendarDateSuggestionListResponse.parse(data);
}

export async function extractCalendarDateSuggestions(input?: {
  matterId?: string | null;
  limit?: number;
}): Promise<CalendarDateSuggestionExtractResponse> {
  const data = await apiRequest<unknown>("/api/calendar/date-suggestions/extract", {
    method: "POST",
    body: {
      matter_id: input?.matterId ?? null,
      limit: input?.limit ?? 50,
    },
  });
  return calendarDateSuggestionExtractResponse.parse(data);
}

export async function reviewCalendarDateSuggestion(input: {
  suggestionId: string;
  action: "confirm" | "reject";
  title?: string | null;
  occurs_on?: string | null;
  event_kind?: CalendarEventKind | null;
  reason?: string | null;
}): Promise<CalendarDateSuggestionReviewResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/date-suggestions/${encodeURIComponent(input.suggestionId)}/review`,
    {
      method: "POST",
      body: {
        action: input.action,
        title: input.title ?? null,
        occurs_on: input.occurs_on ?? null,
        event_kind: input.event_kind ?? null,
        reason: input.reason ?? null,
      },
    },
  );
  return calendarDateSuggestionReviewResponse.parse(data);
}

export async function fetchCalendarDailyBriefing(
  input?: { date?: string | null },
  options?: EndpointRequestOptions,
): Promise<CalendarDailyBriefingResponse> {
  const qs = input?.date ? `?date=${encodeURIComponent(input.date)}` : "";
  const data = await apiGetRequest<unknown>(`/api/calendar/daily-briefing${qs}`, options);
  return calendarDailyBriefingResponse.parse(data);
}

export async function fetchCalendarAvailability(
  input: {
    date: string;
    durationMinutes?: number;
    assigneeMembershipId?: string | null;
    hoursMode?: "business" | "full";
  },
  options?: EndpointRequestOptions,
): Promise<CalendarAvailabilityResponse> {
  const qs = new URLSearchParams({ date: input.date });
  if (input.durationMinutes) qs.set("duration_minutes", String(input.durationMinutes));
  if (input.assigneeMembershipId) qs.set("assignee_membership_id", input.assigneeMembershipId);
  if (input.hoursMode) qs.set("hours_mode", input.hoursMode);
  const data = await apiGetRequest<unknown>(`/api/calendar/availability?${qs.toString()}`, options);
  return calendarAvailabilityResponse.parse(data);
}

export async function previewCalendarSync(input: {
  provider: "outlook" | "google_calendar";
  from?: string | null;
  to?: string | null;
  eventId?: string | null;
  operation?: "upsert" | "delete";
}): Promise<CalendarSyncPreviewResponse> {
  const data = await apiRequest<unknown>("/api/calendar/sync/preview", {
    method: "POST",
    body: {
      provider: input.provider,
      from: input.from ?? null,
      to: input.to ?? null,
      event_id: input.eventId ?? null,
      operation: input.operation ?? "upsert",
    },
  });
  return calendarSyncPreviewResponse.parse(data);
}

export async function deleteHearingFromGoogleCalendar(
  hearingId: string,
): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/google-calendar/hearings/${encodeURIComponent(hearingId)}`,
    { method: "DELETE" },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function syncTaskToOutlook(taskId: string): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/tasks/${encodeURIComponent(taskId)}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function syncDeadlineToOutlook(deadlineId: string): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/deadlines/${encodeURIComponent(deadlineId)}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function syncTaskToGoogleCalendar(taskId: string): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/google-calendar/tasks/${encodeURIComponent(taskId)}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}

export async function syncDeadlineToGoogleCalendar(
  deadlineId: string,
): Promise<CalendarEventSyncResponse> {
  const data = await apiRequest<unknown>(
    `/api/calendar/sync/google-calendar/deadlines/${encodeURIComponent(deadlineId)}`,
    { method: "POST", body: {} },
  );
  return calendarEventSyncResponse.parse(data);
}
