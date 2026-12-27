import { z } from "zod";


export const notificationRuleRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  scope_type: z.enum(["matter", "company", "user"]),
  scope_id: z.string().nullable(),
  event_type: z.enum([
    "hearing_upcoming",
    "new_order_uploaded",
    "stay_status_changed",
  ]),
  channels: z.array(z.enum(["in_app", "email", "sms", "whatsapp"])),
  offset_minutes: z.number().int().nullable(),
  enabled: z.boolean(),
  created_by_membership_id: z.string().nullable(),
  durable_delivery: z.literal("wtd_5_3_foundation_available"),
  created_at: z.string(),
  updated_at: z.string(),
});


export const notificationRuleListResponse = z.object({
  durable_delivery: z.literal("wtd_5_3_foundation_available"),
  rules: z.array(notificationRuleRecord),
});


export const mailboxConnectionRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  membership_id: z.string(),
  provider: z.literal("gmail"),
  provider_account_id: z.string().nullable(),
  display_email: z.string().nullable(),
  status: z.enum(["connected", "revoked", "error"]),
  scopes: z.array(z.string()).default([]),
  last_history_id: z.string().nullable().optional(),
  watch_expires_at: z.string().nullable().optional(),
  last_import_at: z.string().nullable().optional(),
  connected_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const mailboxStatusResponse = z.object({
  provider: z.literal("gmail").default("gmail"),
  configured: z.boolean(),
  webhook_configured: z.boolean(),
  missing_config_names: z.array(z.string()).default([]),
  missing_webhook_config_names: z.array(z.string()).default([]),
  connections: z.array(mailboxConnectionRecord),
});


export const mailboxConnectionStartResponse = z.object({
  provider: z.literal("gmail").default("gmail"),
  provider_available: z.boolean(),
  auth_url: z.string().nullable().optional(),
  unavailable_reason: z.string().nullable().optional(),
});


export const mailboxImportSummary = z.object({
  imported: z.number().int().min(0),
  unmatched: z.number().int().min(0),
  duplicate: z.number().int().min(0),
  failed: z.number().int().min(0),
  attachment_candidates: z.number().int().min(0),
});


export const mailboxMessageImportRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  mailbox_connection_id: z.string(),
  provider: z.enum(["gmail", "outlook_mail"]).default("gmail"),
  matter_id: z.string().nullable(),
  communication_id: z.string().nullable(),
  provider_message_id: z.string(),
  provider_thread_id: z.string().nullable(),
  subject: z.string().nullable(),
  sender_name: z.string().nullable(),
  occurred_at: z.string().nullable(),
  snippet: z.string().nullable(),
  labels: z.array(z.string()).default([]),
  attachment_count: z.number().int().min(0),
  status: z.enum([
    "queued",
    "imported",
    "unmatched",
    "duplicate",
    "failed",
    "dead_letter",
    "ignored",
    "resolved",
    "new",
    "linked_metadata",
    "content_import_requested",
    "content_imported",
  ]),
  last_error_redacted: z.string().nullable(),
  attempts: z.number().int().min(0),
  max_attempts: z.number().int().min(1),
  next_attempt_at: z.string().nullable(),
  dead_letter_reason: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const mailboxImportResponse = z.object({
  summary: mailboxImportSummary,
  imports: z.array(mailboxMessageImportRecord),
});


export const mailboxWatchResponse = z.object({
  provider: z.literal("gmail").default("gmail"),
  watch_started: z.boolean(),
  webhook_configured: z.boolean(),
  history_id: z.string().nullable().optional(),
  watch_expires_at: z.string().nullable().optional(),
  missing_config_names: z.array(z.string()).default([]),
});


export const googleDriveConnectionRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  membership_id: z.string(),
  provider: z.enum(["google_drive", "onedrive_sharepoint"]).default("google_drive"),
  provider_account_id: z.string().nullable(),
  display_email: z.string().nullable(),
  status: z.enum(["connected", "revoked", "error"]),
  scopes: z.array(z.string()).default([]),
  connected_at: z.string().nullable(),
  last_list_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const googleDriveStatusResponse = z.object({
  provider: z.literal("google_drive").default("google_drive"),
  configured: z.boolean(),
  missing_config_names: z.array(z.string()).default([]),
  connections: z.array(googleDriveConnectionRecord),
});


export const googleDriveConnectionStartResponse = z.object({
  provider: z.literal("google_drive").default("google_drive"),
  provider_available: z.boolean(),
  auth_url: z.string().nullable().optional(),
  unavailable_reason: z.string().nullable().optional(),
});


export const googleDriveFileRecord = z.object({
  provider_file_id: z.string(),
  name: z.string(),
  mime_type: z.string().nullable(),
  size_bytes: z.number().int().nonnegative().nullable(),
  modified_time: z.string().nullable(),
  web_url: z.string().nullable(),
});


export const googleDriveFileListResponse = z.object({
  provider: z.enum(["google_drive", "onedrive_sharepoint"]).default("google_drive"),
  connection_id: z.string(),
  files: z.array(googleDriveFileRecord),
});


export const mailboxMessageReviewResponse = z.object({
  import_record: mailboxMessageImportRecord,
  matter_id: z.string().nullable().optional(),
  communication_id: z.string().nullable().optional(),
  note_id: z.string().nullable().optional(),
  task_id: z.string().nullable().optional(),
  content_import_queued: z.boolean().default(false),
});


export const driveSyncControlRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  provider: z.enum(["google_drive", "onedrive_sharepoint"]),
  allowed_folders: z.array(z.string()).default([]),
  blocked_folders: z.array(z.string()).default([]),
  max_file_size_bytes: z.number().int().positive(),
  allowed_mime_types: z.array(z.string()).default([]),
  mode: z.enum(["auto_suggest", "review_import"]).default("review_import"),
  auto_import_enabled: z.boolean().default(false),
  created_at: z.string(),
  updated_at: z.string(),
});


export const driveCandidateRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  provider: z.enum(["google_drive", "onedrive_sharepoint"]),
  provider_file_id: z.string(),
  provider_version: z.string(),
  name: z.string(),
  mime_type: z.string().nullable().optional(),
  size_bytes: z.number().int().nonnegative().nullable().optional(),
  owner_display: z.string().nullable().optional(),
  modified_time: z.string().nullable().optional(),
  folder_path: z.string().nullable().optional(),
  web_url: z.string().nullable().optional(),
  suggested_matter_id: z.string().nullable().optional(),
  linked_matter_id: z.string().nullable().optional(),
  confidence: z.number().nullable().optional(),
  status: z.enum([
    "new",
    "ignored",
    "linked_metadata",
    "content_import_requested",
    "content_imported",
    "failed",
  ]),
  imported_attachment_id: z.string().nullable().optional(),
  provenance: z.record(z.string(), z.unknown()).nullable().optional(),
  last_error_redacted: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const driveCandidateListResponse = z.object({
  candidates: z.array(driveCandidateRecord),
  pending_count: z.number().int().min(0),
});


export const driveCandidateSyncResponse = z.object({
  provider: z.enum(["google_drive", "onedrive_sharepoint"]),
  examined_count: z.number().int().min(0),
  created_count: z.number().int().min(0),
  duplicate_count: z.number().int().min(0),
  candidates: z.array(driveCandidateRecord),
});


export const inboundEmailAliasRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string().nullable().optional(),
  alias_type: z.enum(["tenant", "matter"]),
  alias_address: z.string(),
  status: z.enum(["enabled", "disabled"]),
  allowed_senders: z.array(z.string()).default([]),
  allowed_domains: z.array(z.string()).default([]),
  retention_days: z.number().int().positive(),
  spam_security_status: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const inboundEmailAliasListResponse = z.object({
  aliases: z.array(inboundEmailAliasRecord),
});


export const inboundEmailEventRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  alias_id: z.string().nullable().optional(),
  matched_matter_id: z.string().nullable().optional(),
  linked_matter_id: z.string().nullable().optional(),
  communication_id: z.string().nullable().optional(),
  provider: z.string(),
  provider_message_id: z.string(),
  from_display: z.string().nullable().optional(),
  to_addresses: z.array(z.string()).default([]),
  cc_addresses: z.array(z.string()).default([]),
  subject: z.string().nullable().optional(),
  received_at: z.string(),
  snippet: z.string().nullable().optional(),
  attachment_metadata: z.array(z.record(z.string(), z.unknown())).default([]),
  status: z.enum([
    "new",
    "linked_metadata",
    "content_import_requested",
    "content_imported",
    "ignored",
    "rejected",
    "failed",
  ]),
  redacted_failure_reason: z.string().nullable().optional(),
  provenance: z.record(z.string(), z.unknown()).nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const inboundEmailEventListResponse = z.object({
  events: z.array(inboundEmailEventRecord),
  pending_count: z.number().int().min(0),
});


export const notificationPreferenceRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  membership_id: z.string().nullable().optional(),
  scope: z.enum(["tenant", "user"]),
  channels: z.record(
    z.string(),
    z.object({
      enabled: z.boolean(),
      provider_configured: z.boolean(),
      external_delivery_enabled: z.boolean(),
    }),
  ),
  event_categories: z.record(z.string(), z.boolean()),
  digest_frequency: z.enum(["immediate", "daily", "weekly", "disabled"]),
  quiet_hours: z.object({
    enabled: z.boolean(),
    start: z.string().nullable().optional(),
    end: z.string().nullable().optional(),
    timezone: z.string(),
  }),
  escalation_rules: z.array(z.record(z.string(), z.unknown())).default([]),
  opt_out_categories: z.array(z.string()).default([]),
  external_delivery_policy: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const notificationPreferenceResponse = z.object({
  tenant: notificationPreferenceRecord,
  user: notificationPreferenceRecord,
  external_delivery_enabled: z.boolean(),
  provider_configured: z.record(z.string(), z.boolean()),
});


export const phoneChannelSchema = z.enum(["sms", "whatsapp"]);


export const phoneChannelConsentRecord = z.object({
  channel: phoneChannelSchema,
  opted_in: z.boolean(),
  consent_at: z.string().nullable().optional(),
  opted_out_at: z.string().nullable().optional(),
  opt_out_source: z.string().nullable().optional(),
  tenant_enabled: z.boolean(),
  provider_ready: z.boolean(),
  deliverable: z.boolean(),
  blocked_reason: z.string().nullable().optional(),
});


export const phoneContactRecord = z.object({
  id: z.string(),
  label: z.string().nullable().optional(),
  phone_masked: z.string(),
  is_primary: z.boolean().default(false),
  verified: z.boolean(),
  verified_at: z.string().nullable().optional(),
  verification_pending: z.boolean(),
  verification_channel: phoneChannelSchema.nullable().optional(),
  verification_mode: z.enum(["outbound_code", "inbound_whatsapp"]).nullable().optional(),
  verification_expires_at: z.string().nullable().optional(),
  verification_inbound_code: z.string().nullable().optional(),
  verification_whatsapp_url: z.string().nullable().optional(),
  verification_whatsapp_display_number: z.string().nullable().optional(),
  channels: z.object({
    sms: phoneChannelConsentRecord,
    whatsapp: phoneChannelConsentRecord,
  }),
});


export const phoneContactStatusResponse = z.object({
  phone_masked: z.string().nullable().optional(),
  verified: z.boolean(),
  verified_at: z.string().nullable().optional(),
  verification_pending: z.boolean(),
  verification_channel: phoneChannelSchema.nullable().optional(),
  verification_mode: z.enum(["outbound_code", "inbound_whatsapp"]).nullable().optional(),
  verification_expires_at: z.string().nullable().optional(),
  verification_inbound_code: z.string().nullable().optional(),
  verification_whatsapp_url: z.string().nullable().optional(),
  verification_whatsapp_display_number: z.string().nullable().optional(),
  consent_text_version: z.string(),
  channels: z.object({
    sms: phoneChannelConsentRecord,
    whatsapp: phoneChannelConsentRecord,
  }),
  contacts: z.array(phoneContactRecord).default([]),
  max_contacts: z.number().int().positive().default(10),
});


export const phoneChannelAdminRecord = z.object({
  channel: phoneChannelSchema,
  provider: z.enum(["msg91", "meta-whatsapp"]),
  tenant_enabled: z.boolean(),
  provider_ready: z.boolean(),
  kill_switch_active: z.boolean(),
  transport: z.enum(["mock", "live"]),
  missing_configuration: z.array(z.string()),
  not_ready_reason: z.string().nullable().optional(),
  opted_in_members: z.number().int().min(0),
  opted_in_numbers: z.number().int().min(0).default(0),
});


export const phoneChannelAdminResponse = z.object({
  channels: z.object({
    sms: phoneChannelAdminRecord,
    whatsapp: phoneChannelAdminRecord,
  }),
});

export const phoneTestTemplateSchema = z.enum(["alert", "hearing_reminder"]);


export const phoneTestMessageResponse = z.object({
  intent_id: z.string(),
  channel: phoneChannelSchema,
  template: phoneTestTemplateSchema,
  provider: z.enum(["msg91", "meta-whatsapp", "mock"]),
  provider_template_id: z.string().nullable().optional(),
  provider_message_id: z.string().nullable().optional(),
  delivery_status: z.string(),
  error_code: z.string().nullable().optional(),
  message: z.string(),
});

export type PhoneContactRecord = z.infer<typeof phoneContactRecord>;

export type MailboxConnectionRecord = z.infer<typeof mailboxConnectionRecord>;

export type MailboxStatusResponse = z.infer<typeof mailboxStatusResponse>;

export type MailboxConnectionStartResponse = z.infer<
  typeof mailboxConnectionStartResponse
>;

export type MailboxImportResponse = z.infer<typeof mailboxImportResponse>;

export type MailboxMessageImportRecord = z.infer<typeof mailboxMessageImportRecord>;

export type MailboxMessageReviewResponse = z.infer<typeof mailboxMessageReviewResponse>;

export type MailboxWatchResponse = z.infer<typeof mailboxWatchResponse>;

export type GoogleDriveConnectionRecord = z.infer<typeof googleDriveConnectionRecord>;

export type GoogleDriveStatusResponse = z.infer<typeof googleDriveStatusResponse>;

export type GoogleDriveConnectionStartResponse = z.infer<
  typeof googleDriveConnectionStartResponse
>;

export type GoogleDriveFileRecord = z.infer<typeof googleDriveFileRecord>;

export type GoogleDriveFileListResponse = z.infer<typeof googleDriveFileListResponse>;

export type DriveSyncControlRecord = z.infer<typeof driveSyncControlRecord>;

export type DriveCandidateRecord = z.infer<typeof driveCandidateRecord>;

export type DriveCandidateListResponse = z.infer<typeof driveCandidateListResponse>;

export type DriveCandidateSyncResponse = z.infer<typeof driveCandidateSyncResponse>;

export type InboundEmailAliasRecord = z.infer<typeof inboundEmailAliasRecord>;

export type InboundEmailAliasListResponse =
  z.infer<typeof inboundEmailAliasListResponse>;

export type InboundEmailEventRecord = z.infer<typeof inboundEmailEventRecord>;

export type InboundEmailEventListResponse =
  z.infer<typeof inboundEmailEventListResponse>;

export type NotificationPreferenceResponse =
  z.infer<typeof notificationPreferenceResponse>;

export type PhoneChannel = z.infer<typeof phoneChannelSchema>;

export type PhoneTestTemplate = z.infer<typeof phoneTestTemplateSchema>;

export type PhoneContactStatusResponse = z.infer<typeof phoneContactStatusResponse>;

export type PhoneChannelAdminResponse = z.infer<typeof phoneChannelAdminResponse>;

export type PhoneTestMessageResponse = z.infer<typeof phoneTestMessageResponse>;

export type NotificationRuleRecord = z.infer<typeof notificationRuleRecord>;

export type NotificationRuleListResponse = z.infer<typeof notificationRuleListResponse>;


// Phase B / J12 / M11 — communications log.
export const communicationDirection = z.enum(["outbound", "inbound"]);

export const communicationChannel = z.enum([
  "email", "sms", "phone", "meeting", "note",
]);

export const communicationStatus = z.enum([
  "logged", "queued", "sent", "delivered", "opened", "bounced", "failed",
]);

export const communicationTimelineFilter = z.enum([
  "all",
  "email",
  "platform",
  "notes",
  "attachments",
  "internal",
]);

export const communicationTimelineItemType = z.enum([
  "platform_message",
  "imported_email",
  "email_thread",
  "attachment",
  "internal_note",
  "client_visible_note",
  "outside_counsel_visible_update",
]);

export const communicationVisibilityLabel = z.enum([
  "internal",
  "firm_only",
  "client_visible",
  "outside_counsel_visible",
  "imported_email",
]);


export const communicationRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string().nullable(),
  client_id: z.string().nullable(),
  direction: communicationDirection,
  channel: communicationChannel,
  subject: z.string().nullable(),
  body: z.string(),
  recipient_name: z.string().nullable(),
  recipient_email: z.string().nullable(),
  recipient_phone: z.string().nullable(),
  status: communicationStatus,
  occurred_at: z.string(),
  delivered_at: z.string().nullable(),
  opened_at: z.string().nullable(),
  external_message_id: z.string().nullable(),
  created_by_membership_id: z.string().nullable(),
  created_at: z.string(),
});


export const communicationListResponse = z.object({
  matter_id: z.string(),
  communications: z.array(communicationRecord),
});


export const communicationTimelineAttachmentReference = z.object({
  id: z.string(),
  filename: z.string(),
  content_type: z.string().nullable(),
  size_bytes: z.number().int().nullable(),
  document_type: z.string().nullable(),
  uploaded_by_membership_id: z.string().nullable(),
  submitted_by_portal_user_id: z.string().nullable(),
  created_at: z.string(),
});


export const communicationTimelineItem = z.object({
  id: z.string(),
  item_type: communicationTimelineItemType,
  visibility: communicationVisibilityLabel,
  occurred_at: z.string(),
  title: z.string(),
  preview: z.string().nullable().optional(),
  actor_label: z.string().nullable().optional(),
  direction: communicationDirection.nullable().optional(),
  channel: communicationChannel.nullable().optional(),
  status: communicationStatus.nullable().optional(),
  thread_key: z.string().nullable().optional(),
  source_type: z.string(),
  source_id: z.string(),
  communication_id: z.string().nullable().optional(),
  note_id: z.string().nullable().optional(),
  attachment_id: z.string().nullable().optional(),
  attachment: communicationTimelineAttachmentReference.nullable().optional(),
  metadata: z.record(
    z.string(),
    z.union([z.string(), z.boolean(), z.number(), z.null()]),
  ).default({}),
});


export const communicationTimelineResponse = z.object({
  matter_id: z.string(),
  filter: communicationTimelineFilter,
  generated_at: z.string(),
  items: z.array(communicationTimelineItem),
});


export type CommunicationDirection = z.infer<typeof communicationDirection>;

export type CommunicationChannel = z.infer<typeof communicationChannel>;

export type CommunicationStatus = z.infer<typeof communicationStatus>;

export type CommunicationRecord = z.infer<typeof communicationRecord>;

export type CommunicationListResponse = z.infer<typeof communicationListResponse>;

export type CommunicationTimelineFilter = z.infer<typeof communicationTimelineFilter>;

export type CommunicationTimelineItemType = z.infer<typeof communicationTimelineItemType>;

export type CommunicationVisibilityLabel = z.infer<typeof communicationVisibilityLabel>;

export type CommunicationTimelineAttachmentReference = z.infer<
  typeof communicationTimelineAttachmentReference
>;

export type CommunicationTimelineItem = z.infer<typeof communicationTimelineItem>;

export type CommunicationTimelineResponse = z.infer<typeof communicationTimelineResponse>;


// Phase B M11 slice 2 — email templates + send action.
export const emailTemplateVariable = z.object({
  name: z.string(),
  label: z.string().nullable().optional(),
  required: z.boolean().default(true),
});


export const emailTemplateRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  name: z.string(),
  kind: z.string(),
  description: z.string().nullable(),
  subject_template: z.string(),
  body_template: z.string(),
  variables: z.array(emailTemplateVariable).default([]),
  is_active: z.boolean(),
  created_by_membership_id: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const emailTemplateListResponse = z.object({
  templates: z.array(emailTemplateRecord),
});


export const emailRenderResponse = z.object({
  subject: z.string(),
  body: z.string(),
  missing_variables: z.array(z.string()).default([]),
  invalid_placeholders: z.array(z.string()).default([]),
  resolved_variables: z.record(z.string(), z.string()).default({}),
});


export type EmailTemplateVariable = z.infer<typeof emailTemplateVariable>;

export type EmailTemplateRecord = z.infer<typeof emailTemplateRecord>;

export type EmailTemplateListResponse = z.infer<typeof emailTemplateListResponse>;

export type EmailRenderResponse = z.infer<typeof emailRenderResponse>;
