import { z } from "zod";


// Phase B / J08 / M08 — unified calendar feed.
export const calendarEventKind = z.enum(["hearing", "task", "deadline"]);

export const calendarEventDisplayType = z.enum([
  "hearing",
  "task_date",
  "filing_deadline",
  "internal_target",
  "renewal",
  "client_instruction",
  "reminder",
  "deadline",
]);

export const calendarProvider = z.enum(["outlook", "google_calendar"]);


export const calendarEventRecord = z.object({
  id: z.string(),
  kind: calendarEventKind,
  // Required by the API (CalendarEventRecord); B4-ADJ-04 removed the optional drift.
  display_type: calendarEventDisplayType,
  occurs_on: z.string(), // ISO yyyy-mm-dd
  title: z.string(),
  matter_id: z.string(),
  matter_title: z.string(),
  matter_code: z.string(),
  status: z.string().nullable().optional(),
  ip_docket_id: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
  court_label: z.string().nullable().optional(),
  court_identity: z.string().nullable().optional(),
  forum_display_order: z.number().int().nullable().optional(),
  hearing_time: z.string().nullable().optional(),
  time_status: z.enum(["exact", "session", "time_not_published"]).nullable().optional(),
  session_label: z.string().nullable().optional(),
  timezone: z.string().nullable().optional(),
  case_number: z.string().nullable().optional(),
  client_name: z.string().nullable().optional(),
  owner_membership_id: z.string().nullable().optional(),
  owner_name: z.string().nullable().optional(),
  assignee_membership_id: z.string().nullable().optional(),
  assignee_name: z.string().nullable().optional(),
  priority: z.string().nullable().optional(),
  reminder_summary: z.string().nullable().optional(),
  source_type: z.string().nullable().optional(),
  source_id: z.string().nullable().optional(),
  source_label: z.string().nullable().optional(),
  source_document_id: z.string().nullable().optional(),
  source_page: z.number().int().nullable().optional(),
  source_excerpt: z.string().nullable().optional(),
  is_overdue: z.boolean().optional(),
  is_completed: z.boolean().optional(),
  can_edit: z.boolean().optional(),
  external_sync_status: z.string().nullable().optional(),
});


export const calendarEventListResponse = z.object({
  range_from: z.string(),
  range_to: z.string(),
  events: z.array(calendarEventRecord),
});


// ENH-017 / FT-097 — per-day open-item counts for the Year view.
export const calendarDaySummary = z.object({
  occurs_on: z.string(),
  total: z.number().int().min(1),
  by_display_type: z.partialRecord(calendarEventDisplayType, z.number().int().min(0)),
});


export const calendarSummaryResponse = z.object({
  range_from: z.string(),
  range_to: z.string(),
  total: z.number().int().min(0),
  days: z.array(calendarDaySummary),
});


export const calendarConnectionRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  membership_id: z.string(),
  provider: calendarProvider,
  provider_account_id: z.string().nullable(),
  display_email: z.string().nullable(),
  status: z.enum(["connected", "revoked", "error"]),
  scopes: z.array(z.string()).default([]),
  connected_at: z.string().nullable(),
  last_sync_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const calendarConnectionListResponse = z.object({
  provider: calendarProvider.default("outlook"),
  provider_available: z.boolean(),
  unavailable_reason: z.string().nullable().optional(),
  durable_automation: z.enum([
    "blocked_pending_provider_approval",
    "caseops_to_outlook_hearings_ready",
  ]),
  connections: z.array(calendarConnectionRecord),
});


export const calendarConnectionStartResponse = z.object({
  provider: calendarProvider.default("outlook"),
  provider_available: z.boolean(),
  auth_url: z.string().nullable().optional(),
  unavailable_reason: z.string().nullable().optional(),
});


export const calendarEventSyncStatus = z.enum([
  "pending",
  "synced",
  "failed",
  "retry_scheduled",
  "dead_letter",
  "deleted",
  "delete_pending",
]);


export const calendarEventSyncRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  calendar_connection_id: z.string(),
  source_type: z.enum(["matter_hearing", "matter_deadline", "matter_task"]),
  source_id: z.string(),
  provider_event_id: z.string().nullable(),
  sync_status: calendarEventSyncStatus,
  last_error: z.string().nullable(),
  last_synced_at: z.string().nullable(),
  attempts: z.number().int().min(0).default(0),
  max_attempts: z.number().int().min(1).default(3),
  next_attempt_at: z.string().nullable().optional(),
  dead_letter_reason: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const calendarEventSyncResponse = z.object({
  sync: calendarEventSyncRecord,
});


export const calendarProviderConfigStatus = z.object({
  provider: calendarProvider.default("outlook"),
  configured: z.boolean(),
  missing_config_names: z.array(z.string()).default([]),
});


export const calendarSyncCapabilityStatus = z.object({
  sync_mode: z.literal("manual_bounded").default("manual_bounded"),
  manual_sync_available: z.boolean(),
  durable_automation: z
    .enum([
      "blocked_pending_provider_approval",
      "caseops_to_outlook_hearings_ready",
    ])
    .default("blocked_pending_provider_approval"),
  notification_delivery: z
    .literal("wtd_5_3_foundation_available")
    .default("wtd_5_3_foundation_available"),
  email_invitation_candidates: z
    .enum(["deferred_pending_review_queue", "review_queue_available"])
    .default("review_queue_available"),
});


export const calendarSyncConflictCandidate = z.object({
  id: z.string(),
  conflict_type: z.literal("duplicate_provider_event_id"),
  severity: z.literal("review").default("review"),
  provider: calendarProvider.default("outlook"),
  calendar_connection_id: z.string(),
  provider_event_id: z.string(),
  duplicate_count: z.number().int().min(2),
  source_ids: z.array(z.string()),
  source_types: z.array(z.enum(["matter_hearing", "matter_deadline", "matter_task"])),
  sync_ids: z.array(z.string()),
  message: z.string(),
});


export const calendarSyncConflictSummary = z.object({
  has_conflicts: z.boolean(),
  candidate_count: z.number().int().min(0),
  duplicate_provider_event_count: z.number().int().min(0),
  changed_event_candidate_count: z.number().int().min(0).default(0),
  changed_event_detection: z
    .literal("unsupported_no_provider_snapshot")
    .default("unsupported_no_provider_snapshot"),
});


export const calendarSyncStatusResponse = z.object({
  provider_available: z.boolean(),
  durable_automation: z.enum([
    "blocked_pending_provider_approval",
    "caseops_to_outlook_hearings_ready",
  ]),
  notification_delivery: z
    .literal("wtd_5_3_foundation_available")
    .default("wtd_5_3_foundation_available"),
  capabilities: calendarSyncCapabilityStatus,
  provider_config: z.array(calendarProviderConfigStatus).default([]),
  conflict_summary: calendarSyncConflictSummary,
  conflict_candidates: z.array(calendarSyncConflictCandidate).default([]),
  connections: z.array(calendarConnectionRecord),
  syncs: z.array(calendarEventSyncRecord),
});


export const calendarProviderEventCandidateRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  provider: z.enum(["outlook", "google_calendar"]),
  provider_event_id: z.string(),
  i_cal_uid: z.string().nullable().optional(),
  title: z.string(),
  starts_at: z.string(),
  ends_at: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  organizer_display: z.string().nullable().optional(),
  provider_status: z.string().nullable().optional(),
  suggested_matter_id: z.string().nullable().optional(),
  linked_matter_id: z.string().nullable().optional(),
  linked_hearing_id: z.string().nullable().optional(),
  confidence: z.number().nullable().optional(),
  status: z.enum(["new", "conflict", "accepted", "rejected", "ignored", "failed"]),
  conflict_reason: z.string().nullable().optional(),
  provenance: z.record(z.string(), z.unknown()).nullable().optional(),
  sync_history: z.array(z.record(z.string(), z.unknown())).default([]),
  reviewed_by_membership_id: z.string().nullable().optional(),
  reviewed_at: z.string().nullable().optional(),
  last_error_redacted: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const calendarProviderEventCandidateListResponse = z.object({
  candidates: z.array(calendarProviderEventCandidateRecord),
  pending_count: z.number().int().min(0),
  conflict_count: z.number().int().min(0),
});


export type CalendarEventKind = z.infer<typeof calendarEventKind>;

export type CalendarEventDisplayType = z.infer<typeof calendarEventDisplayType>;

export type CalendarEventRecord = z.infer<typeof calendarEventRecord>;

export type CalendarEventListResponse = z.infer<typeof calendarEventListResponse>;

export type CalendarDaySummary = z.infer<typeof calendarDaySummary>;

export type CalendarSummaryResponse = z.infer<typeof calendarSummaryResponse>;

export type CalendarConnectionRecord = z.infer<typeof calendarConnectionRecord>;

export type CalendarConnectionListResponse = z.infer<typeof calendarConnectionListResponse>;

export type CalendarConnectionStartResponse = z.infer<typeof calendarConnectionStartResponse>;

export type CalendarEventSyncRecord = z.infer<typeof calendarEventSyncRecord>;

export type CalendarEventSyncResponse = z.infer<typeof calendarEventSyncResponse>;

export type CalendarProviderConfigStatus = z.infer<typeof calendarProviderConfigStatus>;

export type CalendarSyncCapabilityStatus = z.infer<typeof calendarSyncCapabilityStatus>;

export type CalendarSyncConflictCandidate = z.infer<typeof calendarSyncConflictCandidate>;

export type CalendarSyncConflictSummary = z.infer<typeof calendarSyncConflictSummary>;

export type CalendarSyncStatusResponse = z.infer<typeof calendarSyncStatusResponse>;

export type CalendarProviderEventCandidateRecord = z.infer<
  typeof calendarProviderEventCandidateRecord
>;

export type CalendarProviderEventCandidateListResponse = z.infer<
  typeof calendarProviderEventCandidateListResponse
>;


export const calendarQuickView = z.enum([
  "today",
  "upcoming_7",
  "upcoming_30",
  "overdue",
  "completed",
]);

export const calendarDateSuggestionSource = z.enum([
  "order",
  "notice",
  "cause_list",
  "email",
]);

export const calendarDateSuggestionStatus = z.enum([
  "review_required",
  "confirmed",
  "rejected",
]);

export const calendarEventHistoryEntry = z.object({
  id: z.string(),
  occurred_at: z.string(),
  action: z.string(),
  action_label: z.string(),
  actor_name: z.string().nullable().optional(),
  summary: z.string(),
  details: z.record(z.string(), z.string().nullable()).default({}),
});

export const calendarAssignableMember = z.object({
  membership_id: z.string(),
  full_name: z.string(),
  email: z.string().nullable().optional(),
  role: z.string(),
});

export const calendarEventExternalSyncInfo = z.object({
  provider: calendarProvider,
  connection_id: z.string(),
  display_email: z.string().nullable().optional(),
  sync_status: z.union([calendarEventSyncStatus, z.literal("not_synced")]),
  provider_event_id: z.string().nullable().optional(),
  last_synced_at: z.string().nullable().optional(),
  approved_scopes: z.array(z.string()).default([]),
});

export const calendarEventReminderInfo = z.object({
  channel: z.string(),
  status: z.string(),
  scheduled_for: z.string().nullable().optional(),
  offset_label: z.string().nullable().optional(),
});

export const calendarEventDetailResponse = z.object({
  event: calendarEventRecord,
  notes: z.string().nullable().optional(),
  location_text: z.string().nullable().optional(),
  meeting_url: z.string().nullable().optional(),
  judge_name: z.string().nullable().optional(),
  matter_url: z.string(),
  source_url: z.string(),
  source_document_url: z.string().nullable().optional(),
  reminders: z.array(calendarEventReminderInfo).default([]),
  history: z.array(calendarEventHistoryEntry).default([]),
  assignable_members: z.array(calendarAssignableMember).default([]),
  external_syncs: z.array(calendarEventExternalSyncInfo).default([]),
});

export const calendarDateSuggestionRecord = z.object({
  id: z.string(),
  source_kind: calendarDateSuggestionSource,
  status: calendarDateSuggestionStatus.default("review_required"),
  suggested_title: z.string(),
  suggested_date: z.string(),
  suggested_event_kind: calendarEventKind,
  suggested_display_type: calendarEventDisplayType,
  matter_id: z.string(),
  matter_code: z.string(),
  matter_title: z.string(),
  source_label: z.string(),
  source_passage: z.string().nullable().optional(),
  source_page: z.number().int().nullable().optional(),
  source_document_id: z.string().nullable().optional(),
  source_url: z.string(),
  confidence_label: z.string().default("medium"),
  created_at: z.string().nullable().optional(),
});

export const calendarDateSuggestionListResponse = z.object({
  suggestions: z.array(calendarDateSuggestionRecord),
  review_required_count: z.number().int().min(0),
  by_source: z.record(z.string(), z.number().int().min(0)).default({}),
});

export const calendarDateSuggestionExtractResponse = z.object({
  examined_count: z.number().int().min(0),
  review_required_count: z.number().int().min(0),
  suggestions: z.array(calendarDateSuggestionRecord),
});

export const calendarDateSuggestionReviewResponse = z.object({
  suggestion: calendarDateSuggestionRecord,
  created_event_id: z.string().nullable().optional(),
});

export const calendarDailyBriefingResponse = z.object({
  briefing_date: z.string(),
  timezone: z.string(),
  today_count: z.number().int().min(0),
  overdue_count: z.number().int().min(0),
  upcoming_7_days_count: z.number().int().min(0),
  upcoming_30_days_count: z.number().int().min(0),
  review_required_suggestions_count: z.number().int().min(0),
  active_reminder_rules_count: z.number().int().min(0),
  queued_reminders_count: z.number().int().min(0),
  highlights: z.array(z.string()).default([]),
  today_events: z.array(calendarEventRecord).default([]),
  overdue_events: z.array(calendarEventRecord).default([]),
});

export const calendarAvailabilitySlot = z.object({
  start_time: z.string(),
  end_time: z.string(),
  duration_minutes: z.number().int().min(15),
  status: z.enum(["free", "busy"]),
  busy_titles: z.array(z.string()).default([]),
});

export const calendarAvailabilityResponse = z.object({
  date: z.string(),
  timezone: z.string(),
  hours_mode: z.enum(["business", "full"]).default("business"),
  duration_minutes: z.number().int().min(15),
  assignee_membership_id: z.string().nullable().optional(),
  assignee_name: z.string().nullable().optional(),
  external_busy_checked: z.boolean().default(false),
  external_busy_note: z.string(),
  busy_events: z.array(calendarEventRecord).default([]),
  suggested_free_slots: z.array(calendarAvailabilitySlot).default([]),
});

export const calendarSyncPreviewItem = z.object({
  event_id: z.string(),
  source_type: z.enum(["matter_hearing", "matter_deadline", "matter_task"]),
  source_id: z.string(),
  title: z.string(),
  occurs_on: z.string(),
  matter_code: z.string(),
  matter_title: z.string(),
  action: z.enum(["create", "update", "delete", "skip"]),
  skip_reason: z.string().nullable().optional(),
});

export const calendarSyncPreviewResponse = z.object({
  provider: calendarProvider,
  connected: z.boolean(),
  display_email: z.string().nullable().optional(),
  approved_scopes: z.array(z.string()).default([]),
  create_count: z.number().int().min(0),
  update_count: z.number().int().min(0),
  delete_count: z.number().int().min(0),
  skip_count: z.number().int().min(0),
  items: z.array(calendarSyncPreviewItem).default([]),
  requires_confirmation: z.boolean().default(true),
  summary: z.string(),
});

export type CalendarQuickView = z.infer<typeof calendarQuickView>;
export type CalendarDateSuggestionSource = z.infer<typeof calendarDateSuggestionSource>;
export type CalendarEventHistoryEntry = z.infer<typeof calendarEventHistoryEntry>;
export type CalendarAssignableMember = z.infer<typeof calendarAssignableMember>;
export type CalendarEventDetailResponse = z.infer<typeof calendarEventDetailResponse>;
export type CalendarDateSuggestionRecord = z.infer<typeof calendarDateSuggestionRecord>;
export type CalendarDateSuggestionListResponse = z.infer<typeof calendarDateSuggestionListResponse>;
export type CalendarDateSuggestionExtractResponse = z.infer<typeof calendarDateSuggestionExtractResponse>;
export type CalendarDateSuggestionReviewResponse = z.infer<typeof calendarDateSuggestionReviewResponse>;
export type CalendarDailyBriefingResponse = z.infer<typeof calendarDailyBriefingResponse>;
export type CalendarAvailabilityResponse = z.infer<typeof calendarAvailabilityResponse>;
export type CalendarSyncPreviewResponse = z.infer<typeof calendarSyncPreviewResponse>;
