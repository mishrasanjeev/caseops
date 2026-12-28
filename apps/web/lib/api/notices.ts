import { apiDownloadRequest, apiRequest } from "@/lib/api/client";
import { fileNameFromDisposition, nameWithExtension, saveBlob } from "@/lib/download";

export type NoticeDirection = "received" | "sent";
export type NoticeSourceKind = "standalone" | "legacy_attachment";
export type NoticeReplyStatus =
  | "reply_pending"
  | "reply_sent"
  | "reply_overdue"
  | "reply_due_today"
  | "reply_due_in_days"
  | "not_required";

export type NoticeMatterLink = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
};

export type NoticeOwnerOption = {
  membership_id: string;
  name: string;
  email: string;
};

export type NoticeRecord = {
  id: string;
  direction: NoticeDirection;
  source_kind: NoticeSourceKind;
  read_only: boolean;
  subject: string;
  type: string | null;
  mode: string | null;
  authority: string | null;
  received_from: string | null;
  summary: string | null;
  response: string | null;
  remarks: string | null;
  internal_spoc: string | null;
  internal_remarks: string | null;
  status: string;
  department: string | null;
  owner_membership_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  received_on: string | null;
  sent_on: string | null;
  reply_due_on: string | null;
  reply_required: boolean;
  reply_sent: boolean;
  reply_sent_on: string | null;
  amount_minor: number | null;
  dispute_amount_minor: number | null;
  recovered_amount_minor: number | null;
  currency: string;
  counsel_engaged: string | null;
  matter_links: NoticeMatterLink[];
  filename: string | null;
  has_file: boolean;
  content_type: string | null;
  size_bytes: number | null;
  last_emailed_at?: string | null;
  last_emailed_to?: string | null;
  last_email_status?: string | null;
  last_email_error?: string | null;
  created_at: string;
  updated_at: string;
};

export type NoticeListResponse = {
  notices: NoticeRecord[];
  total?: number | null;
  next_cursor?: string | null;
};

export type NoticeSummaryResponse = {
  received_count: number;
  sent_count: number;
  pending_reply_count: number;
  overdue_reply_count: number;
  due_today_reply_count: number;
  due_this_week_reply_count: number;
  statuses: string[];
};

export type NoticeSummaryParams = {
  matter_id?: string;
  source_kind?: NoticeSourceKind;
};

export type NoticeListParams = {
  limit?: number;
  cursor?: string | null;
  include_total?: boolean;
  query?: string;
  direction?: NoticeDirection;
  source_kind?: NoticeSourceKind;
  status?: string;
  reply_status?: NoticeReplyStatus;
  authority?: string;
  department?: string;
  matter_id?: string;
  owner_membership_id?: string;
  due_from?: string;
  due_to?: string;
};

export type CreateNoticeInput = {
  direction: NoticeDirection;
  subject: string;
  type?: string | null;
  mode?: string | null;
  authority?: string | null;
  received_from?: string | null;
  summary?: string | null;
  response?: string | null;
  remarks?: string | null;
  status?: string;
  department?: string | null;
  owner_membership_id?: string | null;
  received_on?: string | null;
  sent_on?: string | null;
  reply_due_on?: string | null;
  reply_required?: boolean;
  reply_sent?: boolean;
  reply_sent_on?: string | null;
  amount_minor?: number | null;
  dispute_amount_minor?: number | null;
  recovered_amount_minor?: number | null;
  currency?: string;
  counsel_engaged?: string | null;
  internal_spoc?: string | null;
  internal_remarks?: string | null;
  matter_ids: string[];
  /** Record a notice whose details match an existing one (audited). */
  allow_duplicate?: boolean;
};

export type UpdateNoticeFields = Partial<
  Pick<
    CreateNoticeInput,
    | "direction"
    | "subject"
    | "type"
    | "mode"
    | "authority"
    | "received_from"
    | "summary"
    | "response"
    | "remarks"
    | "status"
    | "department"
    | "owner_membership_id"
    | "received_on"
    | "sent_on"
    | "reply_due_on"
    | "reply_required"
    | "reply_sent"
    | "reply_sent_on"
    | "amount_minor"
    | "dispute_amount_minor"
    | "recovered_amount_minor"
    | "currency"
    | "counsel_engaged"
    | "internal_spoc"
    | "internal_remarks"
    | "matter_ids"
    | "allow_duplicate"
  >
>;

/**
 * Standalone notices use optimistic concurrency just like matter lifecycle
 * changes.  Every browser PATCH must identify the version the user edited so
 * a second tab cannot silently overwrite newer metadata or matter links.
 */
export type UpdateNoticeInput = UpdateNoticeFields & {
  expected_updated_at: string;
};

export async function listNotices(
  params: NoticeListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<NoticeListResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const path = `/api/notices/${query.size > 0 ? `?${query.toString()}` : ""}`;
  return options.signal
    ? apiRequest<NoticeListResponse>(path, { signal: options.signal })
    : apiRequest<NoticeListResponse>(path);
}

export async function fetchNoticeSummary(
  params: NoticeSummaryParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<NoticeSummaryResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const path = `/api/notices/summary${query.size > 0 ? `?${query.toString()}` : ""}`;
  return options.signal
    ? apiRequest<NoticeSummaryResponse>(path, { signal: options.signal })
    : apiRequest<NoticeSummaryResponse>(path);
}

/** The upload allow-list and size cap the API enforces for notice files. */
export type NoticeUploadPolicy = {
  allowed_upload_extensions: string[];
  max_upload_size_bytes: number;
};

export async function getNoticeUploadPolicy(): Promise<NoticeUploadPolicy> {
  return apiRequest<NoticeUploadPolicy>("/api/notices/upload-policy");
}

export async function listNoticeOwners(): Promise<NoticeOwnerOption[]> {
  return apiRequest<NoticeOwnerOption[]>("/api/notices/owners");
}

export async function createNotice(input: CreateNoticeInput): Promise<NoticeRecord> {
  return apiRequest<NoticeRecord>("/api/notices/", {
    method: "POST",
    body: input,
  });
}

export async function getNotice(noticeId: string): Promise<NoticeRecord> {
  return apiRequest<NoticeRecord>(
    `/api/notices/${encodeURIComponent(noticeId)}`,
  );
}

export async function updateNotice(
  noticeId: string,
  input: UpdateNoticeInput,
): Promise<NoticeRecord> {
  return apiRequest<NoticeRecord>(`/api/notices/${encodeURIComponent(noticeId)}`, {
    method: "PATCH",
    body: input,
  });
}

export async function uploadNoticeFile(
  noticeId: string,
  file: File,
  expectedUpdatedAt: string,
): Promise<NoticeRecord> {
  const form = new FormData();
  form.append("file", file);
  form.append("expected_updated_at", expectedUpdatedAt);
  return apiRequest<NoticeRecord>(
    `/api/notices/${encodeURIComponent(noticeId)}/file`,
    {
      method: "POST",
      body: form,
    },
  );
}

export async function downloadNoticeFile(
  noticeId: string,
  fallbackName = "notice-document.pdf",
): Promise<void> {
  const { blob, headers } = await apiDownloadRequest(
    `/api/notices/${encodeURIComponent(noticeId)}/download`,
  );
  // A legacy caller may still pass an extensionless name; the response's
  // content type supplies the extension so the saved file opens.
  const fallback = nameWithExtension(fallbackName, blob.type, "notice-document.pdf");
  saveBlob(blob, fileNameFromDisposition(headers.get("content-disposition"), fallback));
}

export type NoticeEmailRecipientOption = {
  email: string;
  name: string | null;
  source: string;
  matter_id: string | null;
  matter_title: string | null;
  client_id: string | null;
};

export type NoticeEmailRecipientsResponse = {
  notice_id: string;
  default_subject: string;
  default_body: string;
  has_file: boolean;
  filename: string | null;
  recipients: NoticeEmailRecipientOption[];
};

export type NoticeEmailPreviewInput = {
  recipient_email: string;
  recipient_name?: string | null;
  subject?: string | null;
  body?: string | null;
  include_attachment?: boolean;
  matter_id?: string | null;
  client_id?: string | null;
};

export type NoticeEmailPreviewResponse = {
  notice_id: string;
  source_kind: NoticeSourceKind;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  body: string;
  include_attachment: boolean;
  attachment_filename: string | null;
  attachment_size_bytes: number | null;
  matter_id: string | null;
  preview_token: string;
  expires_at: string;
};

export type NoticeEmailSendInput = NoticeEmailPreviewInput & {
  preview_token: string;
};

export type NoticeEmailSendResponse = {
  notice_id: string;
  source_kind: NoticeSourceKind;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  status: "sent" | "failed";
  communication_id: string | null;
  matter_id: string | null;
  attachment_filename: string | null;
  provider_message_id: string | null;
  sent_at: string;
  detail: string;
};

export async function getNoticeEmailRecipients(
  noticeId: string,
): Promise<NoticeEmailRecipientsResponse> {
  return apiRequest<NoticeEmailRecipientsResponse>(
    `/api/notices/${encodeURIComponent(noticeId)}/email-recipients`,
  );
}

export async function previewNoticeEmail(
  noticeId: string,
  input: NoticeEmailPreviewInput,
): Promise<NoticeEmailPreviewResponse> {
  return apiRequest<NoticeEmailPreviewResponse>(
    `/api/notices/${encodeURIComponent(noticeId)}/preview-email`,
    {
      method: "POST",
      body: input,
    },
  );
}

export async function sendNoticeEmail(
  noticeId: string,
  input: NoticeEmailSendInput,
): Promise<NoticeEmailSendResponse> {
  return apiRequest<NoticeEmailSendResponse>(
    `/api/notices/${encodeURIComponent(noticeId)}/send-email`,
    {
      method: "POST",
      body: input,
    },
  );
}

