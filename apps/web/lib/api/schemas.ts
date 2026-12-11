import { z } from "zod";

// Barrel re-exporting flat domain schema modules (Wave 3B).
// `providerOperationResponseClasses` stays declared directly in this file
// because backend contract test `apps/api/tests/test_provider_operations.py`
// inspects this file directly, and its directly dependent schemas stay
// alongside it to keep the module graph strictly acyclic.

export * from "./schemas-core";
export * from "./schemas-matters";
export * from "./schemas-intelligence";
export * from "./schemas-drafting";
export * from "./schemas-ip";
export * from "./schemas-contracts";
export * from "./schemas-calendar";
export * from "./schemas-comms";
export * from "./schemas-admin";
export * from "./schemas-billing";


export const providerOperationResponseClasses = [
  "success",
  "no_change",
  "verified_cached",
  "timeout",
  "authentication",
  "case_not_found",
  "ambiguous_match",
  "match_validation_failed",
  "concurrent_refresh",
  "rate_limit",
  "parse_error",
  "provider_outage",
  "url_failure",
  "removed_document",
  "changed_content",
  "unsupported_access",
  "configuration",
  "policy",
  "unknown",
] as const;


export const providerOperationRecord = z.object({
  id: z.string(),
  job_kind: z.enum([
    "calendar_sync",
    "notification_delivery",
    "case_tracking_poll",
    "case_tracking_record",
    "mailbox_message_import",
    "mailbox_webhook",
    "drive_file_candidate",
    "calendar_event_candidate",
    "inbound_email_event",
    "connector_health",
    "ip_registry_sync",
    "ip_journal_ingestion",
    "source_link_health",
  ]),
  provider: z.string(),
  company_id: z.string(),
  matter_id: z.string().nullable(),
  source_type: z.string().nullable(),
  source_ref: z.string().nullable(),
  provider_item_ref: z.string().nullable(),
  status: z.string(),
  operator_state: z.enum(["open", "ignored", "resolved"]),
  error_redacted: z.string().nullable(),
  dead_letter_reason: z.string().nullable(),
  attempts: z.number().int().min(0),
  max_attempts: z.number().int().min(1),
  next_attempt_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  correlation_ref: z.string().nullable(),
  response_class: z.enum(providerOperationResponseClasses),
  last_attempted_at: z.string().nullable(),
  last_successful_at: z.string().nullable(),
  last_good_at: z.string().nullable(),
  next_scheduled_at: z.string().nullable(),
  freshness_state: z.enum([
    "fresh",
    "stale",
    "never_succeeded",
    "disabled",
    "blocked",
    "unknown",
  ]),
  records_affected: z.number().int().min(0).nullable(),
  estimated_cost_minor: z.number().int().min(0),
  estimated_cost_currency: z.string(),
  estimated_cost_basis: z.string(),
  retryable: z.boolean(),
  quarantined: z.boolean(),
  replay_available: z.boolean(),
  ignore_available: z.boolean(),
  mark_resolved_available: z.boolean(),
  notes: z.array(z.string()).default([]),
});


export const providerOperationListResponse = z.object({
  operations: z.array(providerOperationRecord),
  // The server reads the most recent `page_limit` operations; the counts
  // below describe those rows, and `has_more` says older ones exist.
  returned_count: z.number().int().min(0),
  page_limit: z.number().int().min(1),
  has_more: z.boolean(),
  open_count: z.number().int().min(0),
  ignored_count: z.number().int().min(0),
  resolved_count: z.number().int().min(0),
  replayable_count: z.number().int().min(0),
});


export const providerOperationActionResponse = z.object({
  action: z.enum(["replay", "ignore", "mark_resolved"]),
  changed: z.boolean(),
  message: z.string(),
  operation: providerOperationRecord,
});


export const providerOperationReplayPreviewResponse = z.object({
  preview_token: z.string(),
  expires_at: z.string(),
  operation_count: z.number().int().min(1).max(25),
  estimated_total_cost_minor: z.number().int().min(0),
  currency: z.string(),
  items: z.array(
    z.object({
      operation: providerOperationRecord,
      expected_updated_at: z.string(),
      estimated_cost_minor: z.number().int().min(0),
      currency: z.string(),
      cost_basis: z.string(),
    }),
  ),
  warnings: z.array(z.string()).default([]),
});


export const providerOperationReplayBatchResponse = z.object({
  changed_count: z.number().int().min(0),
  unchanged_count: z.number().int().min(0),
  estimated_total_cost_minor: z.number().int().min(0),
  currency: z.string(),
  operations: z.array(providerOperationActionResponse),
});

export type ProviderOperationRecord = z.infer<typeof providerOperationRecord>;

export type ProviderOperationListResponse =
  z.infer<typeof providerOperationListResponse>;

export type ProviderOperationActionResponse =
  z.infer<typeof providerOperationActionResponse>;

export type ProviderOperationReplayPreviewResponse =
  z.infer<typeof providerOperationReplayPreviewResponse>;

export type ProviderOperationReplayBatchResponse =
  z.infer<typeof providerOperationReplayBatchResponse>;
