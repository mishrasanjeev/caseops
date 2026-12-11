import { apiRequest } from "./client";
import type { InboundEmailEventRecord } from "./schemas";

export type InboundEmailEventAction =
  | "link_to_matter"
  | "create_note"
  | "create_task"
  | "request_attachment_import"
  | "ignore"
  | "reject";

export type InboundEmailEventReviewResponse = {
  event: InboundEmailEventRecord;
  note_id: string | null;
  task_id: string | null;
};

export async function deleteInboundEmailAlias(
  aliasId: string,
): Promise<{ deleted: boolean; alias_id: string }> {
  return apiRequest<{ deleted: boolean; alias_id: string }>(
    `/api/mailbox/inbound-aliases/${encodeURIComponent(aliasId)}`,
    {
      method: "DELETE",
    },
  );
}

export async function reviewInboundEmailEvent(input: {
  eventId: string;
  action: InboundEmailEventAction;
  matterId?: string | null;
  noteBody?: string | null;
  taskTitle?: string | null;
  taskDescription?: string | null;
}): Promise<InboundEmailEventReviewResponse> {
  return apiRequest<InboundEmailEventReviewResponse>(
    `/api/mailbox/inbound-events/${encodeURIComponent(input.eventId)}`,
    {
      method: "PATCH",
      body: {
        action: input.action,
        matter_id: input.matterId || null,
        note_body: input.noteBody || null,
        task_title: input.taskTitle || null,
        task_description: input.taskDescription || null,
      },
    },
  );
}
