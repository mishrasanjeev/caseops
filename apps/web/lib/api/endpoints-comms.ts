import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { type CommunicationChannel, type CommunicationDirection, communicationListResponse, type CommunicationListResponse, communicationRecord, type CommunicationRecord, type CommunicationTimelineFilter, communicationTimelineResponse, type CommunicationTimelineResponse, emailRenderResponse, type EmailRenderResponse, emailTemplateListResponse, type EmailTemplateListResponse, emailTemplateRecord, type EmailTemplateRecord, type EmailTemplateVariable, inboundEmailAliasListResponse, type InboundEmailAliasListResponse, inboundEmailAliasRecord, type InboundEmailAliasRecord, inboundEmailEventListResponse, type InboundEmailEventListResponse, notificationPreferenceResponse, type NotificationPreferenceResponse, notificationRuleListResponse, type NotificationRuleListResponse, notificationRuleRecord, type NotificationRuleRecord, type PhoneChannel, phoneChannelAdminResponse, type PhoneChannelAdminResponse, phoneContactStatusResponse, type PhoneContactStatusResponse, phoneTestMessageResponse, type PhoneTestMessageResponse, type PhoneTestTemplate } from "./schemas-comms";

// --------------------------------------------------------------
// Admin notifications (BUG-013 dashboard)
// --------------------------------------------------------------

export type HearingReminderStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "failed"
  | "cancelled";

export type HearingReminderRecord = {
  id: string;
  company_id: string;
  matter_id: string;
  hearing_id: string;
  recipient_email: string | null;
  channel: string;
  scheduled_for: string;
  status: HearingReminderStatus;
  provider: string | null;
  provider_message_id: string | null;
  last_error: string | null;
  attempts: number;
  sent_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
  intent_ids: string[];
  delivery_status: string | null;
  destination_version: number | null;
  superseded_by_intent_id: string | null;
  fallback_sent: boolean;
};

export type NotificationDeliveryIntentRecord = {
  id: string;
  channel: string;
  status: string;
  event_type: string;
  source_type: string;
  source_id: string;
  scheduled_for: string | null;
  attempts: number;
  destination_version: number;
  destination: string | null;
  critical: boolean;
  suppression_reason: string | null;
  fallback_intent_id: string | null;
  superseded_by_intent_id: string | null;
  recovery_of_intent_id: string | null;
  last_error_redacted: string | null;
  created_at: string;
  updated_at: string;
};

export type EmailSuppressionRecord = {
  id: string;
  provider: string;
  category: string;
  affected_address: string;
  first_occurrence: string;
  last_occurrence: string;
  recovery_action: string | null;
  recovered_at: string | null;
  fallback_sent: boolean;
};

export type NotificationMetrics = {
  due: number;
  attempted: number;
  delivered: number;
  suppressed: number;
  bounced: number;
  failed: number;
  fallback: number;
  stale_queue: number;
  critical_alerts: number;
};

export type HearingReminderListResponse = {
  reminders: HearingReminderRecord[];
  total_queued: number;
  total_sent: number;
  total_delivered: number;
  total_failed: number;
  intents: NotificationDeliveryIntentRecord[];
  suppressions: EmailSuppressionRecord[];
  metrics: NotificationMetrics | null;
};

export async function listAdminNotifications(input?: {
  status?: "all" | HearingReminderStatus;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<HearingReminderListResponse> {
  const qs = new URLSearchParams();
  if (input?.status && input.status !== "all") qs.set("status_filter", input.status);
  if (input?.limit) qs.set("limit", String(input.limit));
  const path = qs.toString()
    ? `/api/admin/notifications?${qs.toString()}`
    : "/api/admin/notifications";
  return apiGetRequest<HearingReminderListResponse>(path, options);
}

export async function testCurrentUserNotification(): Promise<{
  intent: NotificationDeliveryIntentRecord;
  message: string;
}> {
  return apiRequest("/api/notification-preferences/test", { method: "POST", body: {} });
}

export async function previewNotificationRecovery(
  intentId: string,
  options?: EndpointRequestOptions & { readonly client?: unknown },
): Promise<{
  original_intent_id: string;
  recoverable: boolean;
  requires_changed_destination: boolean;
  next_destination_version: number;
  current_status: string;
  impact: string;
}> {
  return apiGetRequest(`/api/admin/notifications/intents/${intentId}/recovery-preview`, options);
}

export async function recoverNotificationIntent(input: {
  intentId: string;
  recoveryAction: string;
  replacementMembershipId?: string | null;
}): Promise<{ intent: NotificationDeliveryIntentRecord; message: string }> {
  return apiRequest(`/api/admin/notifications/intents/${input.intentId}/recover`, {
    method: "POST",
    body: {
      recovery_action: input.recoveryAction,
      replacement_membership_id: input.replacementMembershipId || null,
    },
  });
}

export async function recoverEmailSuppression(input: {
  suppressionId: string;
  recoveryAction: string;
  replacementMembershipId?: string | null;
}): Promise<EmailSuppressionRecord> {
  return apiRequest(`/api/admin/notifications/suppressions/${input.suppressionId}/recover`, {
    method: "POST",
    body: {
      recovery_action: input.recoveryAction,
      replacement_membership_id: input.replacementMembershipId || null,
    },
  });
}

export async function fetchInboundEmailAliases(options?: EndpointRequestOptions): Promise<InboundEmailAliasListResponse> {
  const data = await apiGetRequest<unknown>("/api/mailbox/inbound-aliases", options);
  return inboundEmailAliasListResponse.parse(data);
}

export async function createInboundEmailAlias(input?: {
  matterId?: string | null;
  status?: "enabled" | "disabled";
  allowedSenders?: string[];
  allowedDomains?: string[];
  retentionDays?: number;
}): Promise<InboundEmailAliasRecord> {
  const data = await apiRequest<unknown>("/api/mailbox/inbound-aliases", {
    method: "POST",
    body: {
      matter_id: input?.matterId ?? null,
      status: input?.status ?? "disabled",
      allowed_senders: input?.allowedSenders ?? [],
      allowed_domains: input?.allowedDomains ?? [],
      retention_days: input?.retentionDays ?? 30,
    },
  });
  return inboundEmailAliasRecord.parse(data);
}

export async function updateInboundEmailAlias(input: {
  aliasId: string;
  status?: "enabled" | "disabled";
  allowedSenders?: string[];
  allowedDomains?: string[];
  retentionDays?: number;
}): Promise<InboundEmailAliasRecord> {
  const data = await apiRequest<unknown>(
    `/api/mailbox/inbound-aliases/${input.aliasId}`,
    {
      method: "PATCH",
      body: {
        status: input.status,
        allowed_senders: input.allowedSenders,
        allowed_domains: input.allowedDomains,
        retention_days: input.retentionDays,
      },
    },
  );
  return inboundEmailAliasRecord.parse(data);
}

export async function fetchInboundEmailEvents(input?: {
  status?: string | null;
  matterId?: string | null;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<InboundEmailEventListResponse> {
  const qs = new URLSearchParams();
  if (input?.status) qs.set("status", input.status);
  if (input?.matterId) qs.set("matter_id", input.matterId);
  qs.set("limit", String(input?.limit ?? 50));
  const data = await apiGetRequest<unknown>(`/api/mailbox/inbound-events?${qs.toString()}`, options);
  return inboundEmailEventListResponse.parse(data);
}

export async function fetchNotificationPreferences(options?: EndpointRequestOptions): Promise<NotificationPreferenceResponse> {
  const data = await apiGetRequest<unknown>("/api/notification-preferences", options);
  return notificationPreferenceResponse.parse(data);
}

export async function updateUserNotificationPreferences(input: {
  channels?: Record<string, boolean>;
  eventCategories?: Record<string, boolean>;
  digestFrequency?: "immediate" | "daily" | "weekly" | "disabled";
  optOutCategories?: string[];
}): Promise<NotificationPreferenceResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences", {
    method: "PATCH",
    body: {
      channels: input.channels,
      event_categories: input.eventCategories,
      digest_frequency: input.digestFrequency,
      opt_out_categories: input.optOutCategories,
    },
  });
  return notificationPreferenceResponse.parse(data);
}

export async function fetchTenantNotificationPreferences(options?: EndpointRequestOptions): Promise<NotificationPreferenceResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/notification-preferences", options);
  return notificationPreferenceResponse.parse(data);
}

export async function updateTenantNotificationPreferences(input: {
  channels?: Record<string, boolean>;
  eventCategories?: Record<string, boolean>;
  digestFrequency?: "immediate" | "daily" | "weekly" | "disabled";
}): Promise<NotificationPreferenceResponse> {
  const data = await apiRequest<unknown>("/api/admin/notification-preferences", {
    method: "PATCH",
    body: {
      channels: input.channels,
      event_categories: input.eventCategories,
      digest_frequency: input.digestFrequency,
    },
  });
  return notificationPreferenceResponse.parse(data);
}

export async function fetchPhoneContact(options?: EndpointRequestOptions): Promise<PhoneContactStatusResponse> {
  const data = await apiGetRequest<unknown>("/api/notification-preferences/phone", options);
  return phoneContactStatusResponse.parse(data);
}

export async function startPhoneVerification(input: {
  phoneNumber: string;
  channel: PhoneChannel;
  label?: string;
  contactId?: string;
}): Promise<PhoneContactStatusResponse> {
  const body: Record<string, unknown> = {
    phone_number: input.phoneNumber,
    channel: input.channel,
  };
  if (input.label && input.label.trim()) {
    body.label = input.label.trim();
  }
  if (input.contactId) {
    body.contact_id = input.contactId;
  }
  const data = await apiRequest<unknown>("/api/notification-preferences/phone/verification", {
    method: "POST",
    body,
  });
  return phoneContactStatusResponse.parse(data);
}

export async function confirmPhoneVerification(
  code: string,
  contactId?: string,
): Promise<PhoneContactStatusResponse> {
  const body: Record<string, unknown> = { code };
  if (contactId) {
    body.contact_id = contactId;
  }
  const data = await apiRequest<unknown>(
    "/api/notification-preferences/phone/verification/confirm",
    { method: "POST", body },
  );
  return phoneContactStatusResponse.parse(data);
}

export async function setPhoneConsent(input: {
  channel: PhoneChannel;
  optedIn: boolean;
  consentTextVersion?: string;
  contactId?: string;
}): Promise<PhoneContactStatusResponse> {
  const body: Record<string, unknown> = {
    channel: input.channel,
    opted_in: input.optedIn,
    consent_text_version: input.optedIn ? input.consentTextVersion : undefined,
  };
  if (input.contactId) {
    body.contact_id = input.contactId;
  }
  const data = await apiRequest<unknown>("/api/notification-preferences/phone/consent", {
    method: "POST",
    body,
  });
  return phoneContactStatusResponse.parse(data);
}

export async function removePhoneContact(contactId?: string): Promise<PhoneContactStatusResponse> {
  const path = contactId
    ? `/api/notification-preferences/phone/${encodeURIComponent(contactId)}`
    : "/api/notification-preferences/phone";
  const data = await apiRequest<unknown>(path, {
    method: "DELETE",
  });
  return phoneContactStatusResponse.parse(data);
}

export async function sendPhoneTestMessage(input: {
  channel: PhoneChannel;
  template: PhoneTestTemplate;
}): Promise<PhoneTestMessageResponse> {
  const data = await apiRequest<unknown>("/api/notification-preferences/phone/test", {
    method: "POST",
    body: {
      channel: input.channel,
      template: input.template,
    },
  });
  return phoneTestMessageResponse.parse(data);
}

export async function fetchAdminPhoneChannels(options?: EndpointRequestOptions): Promise<PhoneChannelAdminResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/notification-phone-channels", options);
  return phoneChannelAdminResponse.parse(data);
}

export type NotificationRuleInput = {
  scope_type: "company" | "matter" | "user";
  scope_id?: string | null;
  event_type: "hearing_upcoming" | "new_order_uploaded" | "stay_status_changed";
  channels: Array<"in_app" | "email" | "sms" | "whatsapp">;
  offset_minutes?: number | null;
  enabled?: boolean;
};

export async function listNotificationRules(options?: EndpointRequestOptions): Promise<NotificationRuleListResponse> {
  const data = await apiGetRequest<unknown>("/api/notification-rules", options);
  return notificationRuleListResponse.parse(data);
}

export async function createNotificationRule(
  input: NotificationRuleInput,
): Promise<NotificationRuleRecord> {
  const data = await apiRequest<unknown>("/api/notification-rules", {
    method: "POST",
    body: input,
  });
  return notificationRuleRecord.parse(data);
}

export async function updateNotificationRule(
  ruleId: string,
  input: Partial<NotificationRuleInput>,
): Promise<NotificationRuleRecord> {
  const data = await apiRequest<unknown>(`/api/notification-rules/${ruleId}`, {
    method: "PATCH",
    body: input,
  });
  return notificationRuleRecord.parse(data);
}

export async function deleteNotificationRule(ruleId: string): Promise<void> {
  await apiRequest<void>(`/api/notification-rules/${ruleId}`, {
    method: "DELETE",
  });
}

export async function fetchMatterCommunications(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<CommunicationListResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/communications`, options,
  );
  return communicationListResponse.parse(data);
}

export async function fetchMatterCommunicationTimeline(input: {
  matterId: string;
  filter?: CommunicationTimelineFilter;
}, options?: EndpointRequestOptions): Promise<CommunicationTimelineResponse> {
  const params = new URLSearchParams();
  if (input.filter && input.filter !== "all") {
    params.set("filter", input.filter);
  }
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiGetRequest<unknown>(
    `/api/matters/${input.matterId}/communications/timeline${suffix}`, options,
  );
  return communicationTimelineResponse.parse(data);
}

export async function createMatterCommunication(input: {
  matterId: string;
  channel: CommunicationChannel;
  body: string;
  direction?: CommunicationDirection;
  subject?: string | null;
  recipient_name?: string | null;
  recipient_email?: string | null;
  recipient_phone?: string | null;
  occurred_at?: string | null;
  client_id?: string | null;
}): Promise<CommunicationRecord> {
  const { matterId, ...rest } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/communications`,
    { method: "POST", body: rest },
  );
  return communicationRecord.parse(data);
}

// Phase B M11 slice 2 — email templates + Compose & send.
export async function listEmailTemplates(
  includeInactive = false,
  options?: EndpointRequestOptions,
): Promise<EmailTemplateListResponse> {
  const path = includeInactive
    ? "/api/admin/email-templates?include_inactive=true"
    : "/api/admin/email-templates";
  const data = await apiGetRequest<unknown>(path, options);
  return emailTemplateListResponse.parse(data);
}

export async function createEmailTemplate(input: {
  name: string;
  kind: string;
  subject_template: string;
  body_template: string;
  description?: string | null;
  variables?: EmailTemplateVariable[];
}): Promise<EmailTemplateRecord> {
  const data = await apiRequest<unknown>("/api/admin/email-templates", {
    method: "POST",
    body: input,
  });
  return emailTemplateRecord.parse(data);
}

export async function updateEmailTemplate(input: {
  templateId: string;
  expected_updated_at: string;
  name?: string;
  kind?: string;
  subject_template?: string;
  body_template?: string;
  description?: string | null;
  variables?: EmailTemplateVariable[];
}): Promise<EmailTemplateRecord> {
  const { templateId, ...body } = input;
  const data = await apiRequest<unknown>(
    `/api/admin/email-templates/${templateId}`,
    { method: "PATCH", body },
  );
  return emailTemplateRecord.parse(data);
}

export async function archiveEmailTemplate(
  templateId: string,
): Promise<EmailTemplateRecord> {
  const data = await apiRequest<unknown>(
    `/api/admin/email-templates/${templateId}`,
    { method: "DELETE" },
  );
  return emailTemplateRecord.parse(data);
}

export async function renderEmailTemplate(input: {
  templateId: string;
  variables: Record<string, string>;
}): Promise<EmailRenderResponse> {
  const data = await apiRequest<unknown>(
    `/api/admin/email-templates/${input.templateId}/render`,
    { method: "POST", body: { variables: input.variables } },
  );
  return emailRenderResponse.parse(data);
}

export async function sendMatterEmail(input: {
  matterId: string;
  templateId: string;
  recipient_email: string;
  recipient_name?: string | null;
  variables: Record<string, string>;
  client_id?: string | null;
  preview_token: string;
}): Promise<CommunicationRecord> {
  const { matterId, ...rest } = input;
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/communications/send-email`,
    {
      method: "POST",
      body: {
        template_id: rest.templateId,
        recipient_email: rest.recipient_email,
        recipient_name: rest.recipient_name,
        variables: rest.variables,
        client_id: rest.client_id,
        preview_token: rest.preview_token,
      },
    },
  );
  return communicationRecord.parse(data);
}
