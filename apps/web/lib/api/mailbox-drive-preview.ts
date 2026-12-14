import { apiBlobDataRequest, apiRequest } from "./client";

export type DrivePreviewKind = "pdf" | "docx" | "image" | "text" | "unsupported";

export type BlobDataResult = {
  blob: Blob;
  headers: Headers;
  contentType: string;
};

export type MailboxMessagePreviewAttachment = {
  id: string | null;
  filename: string;
  content_type: string | null;
  size_bytes: number | null;
  status: "needs_review" | "approved_imported" | "rejected" | "duplicate_skipped" | null;
  attachment_key?: string | null;
  downloadable?: boolean;
  preview_kind?: DrivePreviewKind;
  preview_supported?: boolean;
};

export type MailboxMessagePreviewResponse = {
  id: string;
  provider: "gmail" | "outlook_mail";
  matter_id: string | null;
  status: string;
  subject: string | null;
  sender_name: string | null;
  sender_email: string | null;
  recipient: string | null;
  received_at: string | null;
  snippet: string | null;
  body_text: string | null;
  body_html: string | null;
  attachment_count: number;
  attachments: MailboxMessagePreviewAttachment[];
  live_content_loaded: boolean;
  fallback_reason: string | null;
};

export type DriveCandidatePreviewResponse = {
  id: string;
  provider: "google_drive" | "onedrive_sharepoint";
  name: string;
  mime_type: string | null;
  size_bytes: number | null;
  owner_display: string | null;
  modified_time: string | null;
  folder_path: string | null;
  web_url: string | null;
  status: string;
  imported_attachment_id: string | null;
  preview_kind: DrivePreviewKind;
  preview_supported: boolean;
  content_available: boolean;
  unavailable_reason: string | null;
};

export async function fetchMailboxMessagePreview(
  messageId: string,
): Promise<MailboxMessagePreviewResponse> {
  return apiRequest<MailboxMessagePreviewResponse>(
    `/api/mailbox/messages/${encodeURIComponent(messageId)}/preview`,
  );
}

export async function fetchMailboxAttachmentContent(
  messageId: string,
  attachmentKey: string,
  signal?: AbortSignal,
  options?: { download?: boolean },
): Promise<BlobDataResult> {
  const query = options?.download ? "?download=1" : "";
  const response = await apiBlobDataRequest(
    `/api/mailbox/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentKey)}/content${query}`,
    {
      signal,
      timeoutMs: 60_000,
      maxBytes: 32 * 1024 * 1024,
    },
  );
  const contentType =
    response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ??
    "application/octet-stream";
  return { blob: response.blob, headers: response.headers, contentType };
}

export async function fetchDriveCandidatePreview(
  candidateId: string,
): Promise<DriveCandidatePreviewResponse> {
  return apiRequest<DriveCandidatePreviewResponse>(
    `/api/drive/candidates/${encodeURIComponent(candidateId)}/preview`,
  );
}

export async function fetchDriveCandidateContent(
  candidateId: string,
  signal?: AbortSignal,
): Promise<BlobDataResult> {
  const response = await apiBlobDataRequest(
    `/api/drive/candidates/${encodeURIComponent(candidateId)}/content`,
    {
      signal,
      timeoutMs: 60_000,
      maxBytes: 32 * 1024 * 1024,
    },
  );
  const contentType =
    response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ??
    "application/octet-stream";
  return { blob: response.blob, headers: response.headers, contentType };
}
