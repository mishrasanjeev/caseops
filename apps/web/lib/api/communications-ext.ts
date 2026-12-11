import { z } from "zod";

import { apiRequest } from "./client";
import { communicationRecord } from "./schemas";
import type { CommunicationChannel, CommunicationRecord } from "./schemas";

export const composeEmailAttachmentSummary = z.object({
  attachment_id: z.string(),
  filename: z.string(),
  content_type: z.string().nullable().optional().default(null),
  size_bytes: z.number().int().nonnegative(),
  sha256_hex: z.string().optional(),
});

export type ComposeEmailAttachmentSummary = z.infer<
  typeof composeEmailAttachmentSummary
>;

export type ComposeEmailMatterAttachment = {
  id: string;
  filename: string;
  content_type: string | null;
  size_bytes: number | null;
};

export async function updateMatterCommunication(input: {
  matterId: string;
  communicationId: string;
  channel?: CommunicationChannel;
  direction?: "outbound" | "inbound";
  subject?: string | null;
  body?: string;
  recipient_name?: string | null;
}): Promise<CommunicationRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${encodeURIComponent(input.matterId)}/communications/${encodeURIComponent(input.communicationId)}`,
    {
      method: "PATCH",
      body: {
        ...(input.channel !== undefined ? { channel: input.channel } : {}),
        ...(input.direction !== undefined ? { direction: input.direction } : {}),
        ...(input.subject !== undefined ? { subject: input.subject } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.recipient_name !== undefined
          ? { recipient_name: input.recipient_name }
          : {}),
      },
    },
  );
  return communicationRecord.parse(data);
}

export async function deleteMatterCommunication(input: {
  matterId: string;
  communicationId: string;
}): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${encodeURIComponent(input.matterId)}/communications/${encodeURIComponent(input.communicationId)}`,
    { method: "DELETE" },
  );
}

export async function uploadComposeEmailAttachment(input: {
  matterId: string;
  file: File;
}): Promise<ComposeEmailAttachmentSummary> {
  const body = new FormData();
  body.append("file", input.file);
  const data = await apiRequest<unknown>(
    `/api/matters/${encodeURIComponent(input.matterId)}/communications/email-attachments`,
    { method: "POST", body },
  );
  return composeEmailAttachmentSummary.parse(data);
}

export async function fetchMatterCommunicationsRecords(
  matterId: string,
): Promise<CommunicationRecord[]> {
  const data = await apiRequest<{ communications?: unknown[] }>(
    `/api/matters/${encodeURIComponent(matterId)}/communications`,
  );
  if (!Array.isArray(data?.communications)) return [];
  return data.communications.map((row) => communicationRecord.parse(row));
}

export async function fetchMatterAttachmentsForEmail(
  matterId: string,
): Promise<ComposeEmailMatterAttachment[]> {
  const data = await apiRequest<{
    attachments?: Array<{
      id?: string;
      original_filename?: string | null;
      filename?: string | null;
      content_type?: string | null;
      size_bytes?: number | null;
    }>;
  }>(`/api/matters/${encodeURIComponent(matterId)}/workspace`);
  if (!Array.isArray(data?.attachments)) return [];
  return data.attachments
    .filter((item): item is Required<Pick<typeof item, "id">> & typeof item => Boolean(item?.id))
    .map((item) => ({
      id: item.id,
      filename: item.original_filename ?? item.filename ?? "Document",
      content_type: item.content_type ?? null,
      size_bytes: item.size_bytes ?? null,
    }));
}
