"use client";

// J12 / M11: communication history, manual logs and guarded email composition.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarClock,
  Loader2,
  Mail,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  Send,
  ShieldCheck,
  StickyNote,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  deliverMatterEmail,
  listMatterEmailTemplates,
} from "@/lib/api/communications-email";
import {
  deleteMatterCommunication,
  fetchMatterAttachmentsForEmail,
  fetchMatterCommunicationsRecords,
  updateMatterCommunication,
} from "@/lib/api/communications-ext";
import {
  createMatterCommunication,
  fetchMatterCommunicationTimeline,
} from "@/lib/api/endpoints";
import type {
  CommunicationChannel,
  CommunicationTimelineFilter,
  CommunicationTimelineItem,
} from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import { formatLegalDateTime } from "@/lib/dates";
import { meaningfulTextError } from "@/lib/field-validation";
import { ComposeEmailForm, type EmailSubmission } from "./ComposeEmailForm";

const CHANNEL_ICON: Record<CommunicationChannel, typeof Mail> = {
  email: Mail,
  sms: MessageSquare,
  phone: Phone,
  meeting: Users,
  note: StickyNote,
};

const CHANNEL_LABEL: Record<CommunicationChannel, string> = {
  email: "Email",
  sms: "SMS",
  phone: "Phone",
  meeting: "Meeting",
  note: "Note",
};

const TIMELINE_FILTERS: Array<{
  key: CommunicationTimelineFilter;
  label: string;
}> = [
  { key: "all", label: "All" },
  { key: "email", label: "Email" },
  { key: "platform", label: "Platform" },
  { key: "notes", label: "Notes" },
  { key: "attachments", label: "Attachments" },
  { key: "internal", label: "Internal" },
];

const VISIBILITY_LABEL: Record<CommunicationTimelineItem["visibility"], string> = {
  internal: "Internal",
  firm_only: "Firm only",
  client_visible: "Client visible",
  outside_counsel_visible: "Outside counsel",
  imported_email: "Imported email",
};

const ITEM_TYPE_LABEL: Record<CommunicationTimelineItem["item_type"], string> = {
  platform_message: "Platform",
  imported_email: "Imported email",
  email_thread: "Email thread",
  attachment: "Attachment",
  internal_note: "Internal note",
  client_visible_note: "Client note",
  outside_counsel_visible_update: "Outside counsel",
};

type EditingCommunication = {
  communicationId: string;
  channel: CommunicationChannel;
  direction: "outbound" | "inbound";
  subject: string;
  body: string;
  recipient: string;
};

function formatLocal(iso: string): string {
  return formatLegalDateTime(iso);
}

function isEditableManualRow(row: CommunicationTimelineItem): boolean {
  if (!row.communication_id) return false;
  const meta = row.metadata ?? {};
  if (typeof meta.editable === "boolean") return meta.editable;
  return row.item_type === "platform_message" && row.status === "logged";
}

export default function MatterCommunicationsPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const canWrite = useCapability("communications:write");

  const [composing, setComposing] = useState(false);
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<EditingCommunication | null>(null);
  const [deletingRow, setDeletingRow] = useState<CommunicationTimelineItem | null>(
    null,
  );
  const [timelineFilter, setTimelineFilter] =
    useState<CommunicationTimelineFilter>("all");

  const query = useQuery({
    queryKey: ["matters", matterId, "communications", "timeline", timelineFilter],
    queryFn: () =>
      fetchMatterCommunicationTimeline({
        matterId,
        filter: timelineFilter,
      }),
  });

  const templatesQuery = useQuery({
    queryKey: ["matters", matterId, "communications", "templates"],
    queryFn: () => listMatterEmailTemplates(matterId),
    enabled: sending, // only load when the Compose dialog opens
  });

  const matterAttachmentsQuery = useQuery({
    queryKey: ["matters", matterId, "communications", "email-matter-attachments"],
    queryFn: () => fetchMatterAttachmentsForEmail(matterId),
    enabled: sending,
  });

  const createMutation = useMutation({
    mutationFn: (input: {
      channel: CommunicationChannel;
      body: string;
      subject: string | null;
      recipient_name: string | null;
      direction: "outbound" | "inbound";
    }) =>
      createMatterCommunication({
        matterId,
        channel: input.channel,
        body: input.body,
        subject: input.subject,
        recipient_name: input.recipient_name,
        direction: input.direction,
      }),
    onSuccess: async () => {
      toast.success("Logged.");
      setComposing(false);
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "communications"],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not log communication."));
    },
  });

  const updateMutation = useMutation({
    mutationFn: (input: {
      communicationId: string;
      channel: CommunicationChannel;
      body: string;
      subject: string | null;
      recipient_name: string | null;
      direction: "outbound" | "inbound";
    }) =>
      updateMatterCommunication({
        matterId,
        communicationId: input.communicationId,
        channel: input.channel,
        body: input.body,
        subject: input.subject,
        recipient_name: input.recipient_name,
        direction: input.direction,
      }),
    onSuccess: async () => {
      toast.success("Communication updated.");
      setEditing(null);
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "communications"],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update communication."));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (communicationId: string) =>
      deleteMatterCommunication({ matterId, communicationId }),
    onSuccess: async () => {
      toast.success("Communication deleted.");
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "communications"],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not delete communication."));
    },
  });

  const sendMutation = useMutation({
    mutationFn: (input: EmailSubmission) => deliverMatterEmail(matterId, input),
    onSuccess: async () => {
      toast.success("Email sent.");
      setSending(false);
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "communications"],
      });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not send email.")),
  });

  async function startEditing(row: CommunicationTimelineItem) {
    if (!row.communication_id) return;
    setComposing(false);
    setSending(false);
    const meta = row.metadata ?? {};
    const initial: EditingCommunication = {
      communicationId: row.communication_id,
      channel: row.channel ?? "phone",
      direction: row.direction === "inbound" ? "inbound" : "outbound",
      subject:
        typeof meta.subject === "string"
          ? meta.subject
          : row.title && !row.title.startsWith("Phone ") && !row.title.startsWith("Meeting ")
            ? row.title
            : "",
      body: row.preview ?? "",
      recipient: typeof meta.recipient_name === "string" ? meta.recipient_name : "",
    };
    setEditing(initial);
    // Hydrate the complete untruncated manual communication if available.
    try {
      const records = await fetchMatterCommunicationsRecords(matterId);
      const exact = records.find((item) => item.id === row.communication_id);
      if (exact) {
        setEditing({
          communicationId: exact.id,
          channel: exact.channel,
          direction: exact.direction,
          subject: exact.subject ?? "",
          body: exact.body,
          recipient: exact.recipient_name ?? "",
        });
      }
    } catch {
      // Keep the timeline-populated values if the standalone lookup fails.
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[var(--color-ink)]">
            Communications
          </h1>
          <p className="mt-1 text-xs text-[var(--color-mute)]">
            Review platform messages, imported emails, notes, and attachment
            references newest first.
          </p>
        </div>
        {canWrite ? (
          <div className="flex min-w-0 w-full flex-wrap items-center gap-2 sm:w-auto">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setComposing((c) => !c);
                setSending(false);
                setEditing(null);
              }}
              data-testid="comm-log-toggle"
            >
              <Plus className="h-4 w-4" aria-hidden />
              {composing ? "Cancel" : "Log communication"}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setSending((c) => !c);
                setComposing(false);
                setEditing(null);
              }}
              data-testid="comm-send-toggle"
            >
              <Send className="h-4 w-4" aria-hidden />
              {sending ? "Cancel" : "Compose & send"}
            </Button>
          </div>
        ) : null}
      </header>

      {composing ? (
        <LogForm
          mode="create"
          submitting={createMutation.isPending}
          onSubmit={(input) => createMutation.mutate(input)}
        />
      ) : null}

      {editing ? (
        <LogForm
          key={editing.communicationId}
          mode="edit"
          initialValues={editing}
          submitting={updateMutation.isPending}
          onCancel={() => setEditing(null)}
          onSubmit={(input) =>
            updateMutation.mutate({
              communicationId: editing.communicationId,
              ...input,
            })
          }
        />
      ) : null}

      {sending ? (
        <ComposeEmailForm
          key={matterId}
          matterId={matterId}
          templates={templatesQuery.data?.templates ?? []}
          matterAttachments={matterAttachmentsQuery.data ?? []}
          loading={templatesQuery.isPending}
          templateError={
            templatesQuery.isError
              ? apiErrorMessage(templatesQuery.error, "Could not load templates.")
              : null
          }
          submitting={sendMutation.isPending}
          onSubmit={(input) => sendMutation.mutate(input)}
        />
      ) : null}

      <TimelineFilterBar
        selected={timelineFilter}
        onSelect={setTimelineFilter}
      />

      {query.isError ? (
        <QueryErrorState
          title="Could not load communication timeline"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : query.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : query.data && query.data.items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {query.data.items.map((row) => {
            const canModifyRow = canWrite && isEditableManualRow(row);
            return (
              <CommunicationTimelineRow
                key={row.id}
                matterId={matterId}
                row={row}
                canModify={canModifyRow}
                onEdit={() => void startEditing(row)}
                onDelete={() => setDeletingRow(row)}
              />
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={ArrowLeft}
          title="No communications yet"
          description={
            canWrite
              ? "Click 'Log communication' above to record a call, meeting, email, or note."
              : "No one has logged anything against this matter yet."
          }
        />
      )}

      {deletingRow && deletingRow.communication_id ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeletingRow(null);
          }}
          title="Delete this logged communication?"
          description={`"${deletingRow.title}" will be removed from this matter's communication timeline and the deletion will be recorded in the audit trail.`}
          confirmLabel="Delete communication"
          pendingLabel="Deleting…"
          onConfirm={() =>
            deleteMutation.mutateAsync(deletingRow.communication_id!)
          }
          errorFallback="Could not delete communication."
          testId="comm-delete-dialog"
        />
      ) : null}
    </div>
  );
}

function TimelineFilterBar({
  selected,
  onSelect,
}: {
  selected: CommunicationTimelineFilter;
  onSelect: (filter: CommunicationTimelineFilter) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Timeline filters">
      {TIMELINE_FILTERS.map((filter) => (
        <button
          key={filter.key}
          type="button"
          onClick={() => onSelect(filter.key)}
          className={cn(
            "rounded-md border px-3 py-1.5 text-xs font-medium transition",
            selected === filter.key
              ? "border-[var(--color-brand-700)] bg-[var(--color-brand-700)] text-white"
              : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)] hover:border-[var(--color-brand-700)]",
          )}
          data-testid={`comm-timeline-filter-${filter.key}`}
        >
          {filter.label}
        </button>
      ))}
    </div>
  );
}

function CommunicationTimelineRow({
  matterId,
  row,
  canModify,
  onEdit,
  onDelete,
}: {
  matterId: string;
  row: CommunicationTimelineItem;
  canModify: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const Icon =
    row.item_type === "attachment"
      ? Paperclip
      : row.item_type === "internal_note"
        ? ShieldCheck
        : row.channel
          ? CHANNEL_ICON[row.channel]
          : MessageSquare;
  const accent =
    row.direction === "outbound"
      ? "bg-[var(--color-brand-700)]"
      : row.item_type === "internal_note"
        ? "bg-[var(--color-warning-500)]"
        : row.item_type === "attachment"
          ? "bg-[var(--color-success-500)]"
          : "bg-[var(--color-info-500)]";
  return (
    <li
      className="rounded-md border border-[var(--color-line)] bg-white p-4"
      data-testid={`communication-timeline-${row.id}`}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white",
            accent,
          )}
        >
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-[var(--color-ink)]">
                {row.title}
              </span>
              <span className="text-xs tabular-nums text-[var(--color-mute)]">
                <CalendarClock className="mr-1 inline h-3 w-3" aria-hidden />
                {formatLocal(row.occurred_at)}
              </span>
              {row.actor_label ? (
                <span className="text-xs text-[var(--color-mute)]">
                  {row.actor_label}
                </span>
              ) : null}
            </div>
            {canModify && row.communication_id ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onEdit}
                  data-testid={`comm-edit-${row.communication_id}`}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                  Edit
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-[var(--color-danger-text)]"
                  onClick={onDelete}
                  data-testid={`comm-delete-${row.communication_id}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Delete
                </Button>
              </div>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rounded bg-[var(--color-line-1)] px-2 py-0.5 text-xs font-medium text-[var(--color-ink-2)]">
              {ITEM_TYPE_LABEL[row.item_type]}
            </span>
            <span className="rounded bg-[var(--color-line-1)] px-2 py-0.5 text-xs font-medium text-[var(--color-ink-2)]">
              {VISIBILITY_LABEL[row.visibility]}
            </span>
            {row.thread_key ? (
              <span className="rounded bg-[var(--color-line-1)] px-2 py-0.5 text-xs font-medium text-[var(--color-mute)]">
                Threaded
              </span>
            ) : null}
          </div>
          {row.preview ? (
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-[var(--color-ink-2)]">
              {row.preview}
            </p>
          ) : null}
          {row.attachment ? (
            <div className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-line-1)]/40 px-3 py-2 text-xs text-[var(--color-ink-2)]">
              <Paperclip className="mr-1 inline h-3.5 w-3.5" aria-hidden />
              <Link
                href={`/app/matters/${encodeURIComponent(matterId)}/documents/${encodeURIComponent(row.attachment.id)}/view`}
                className="font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                data-testid={`comm-attachment-link-${row.attachment.id}`}
              >
                {row.attachment.filename}
              </Link>
              {row.attachment.size_bytes !== null ? (
                <span className="text-[var(--color-mute)]">
                  {" "}
                  ({formatBytes(row.attachment.size_bytes)})
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function LogForm({
  mode,
  initialValues,
  submitting,
  onCancel,
  onSubmit,
}: {
  mode: "create" | "edit";
  initialValues?: {
    channel: CommunicationChannel;
    direction: "outbound" | "inbound";
    subject: string;
    body: string;
    recipient: string;
  };
  submitting: boolean;
  onCancel?: () => void;
  onSubmit: (input: {
    channel: CommunicationChannel;
    direction: "outbound" | "inbound";
    body: string;
    subject: string | null;
    recipient_name: string | null;
  }) => void;
}) {
  const [channel, setChannel] = useState<CommunicationChannel>(
    initialValues?.channel ?? "phone",
  );
  const [direction, setDirection] = useState<"outbound" | "inbound">(
    initialValues?.direction ?? "outbound",
  );
  const [subject, setSubject] = useState(initialValues?.subject ?? "");
  const [body, setBody] = useState(initialValues?.body ?? "");
  const [recipient, setRecipient] = useState(initialValues?.recipient ?? "");
  const [errors, setErrors] = useState<{
    recipient?: string | null;
    subject?: string | null;
    body?: string | null;
  }>({});

  function validateFields() {
    const next = {
      recipient: meaningfulTextError(recipient, "Recipient", {
        required: false,
        minLength: 2,
        maxLength: 255,
      }),
      subject: meaningfulTextError(subject, "Subject", {
        required: false,
        minLength: 2,
        maxLength: 400,
      }),
      body: meaningfulTextError(body, "Body", {
        required: true,
        minLength: 2,
        maxLength: 20000,
      }),
    };
    setErrors(next);
    return !next.recipient && !next.subject && !next.body;
  }

  return (
    <Card data-testid={mode === "edit" ? "comm-edit-form" : "comm-log-form"}>
      <CardHeader>
        <CardTitle as="h2" className="text-base">
          {mode === "edit" ? "Edit logged communication" : "Log a communication"}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!validateFields()) return;
            onSubmit({
              channel,
              direction,
              body: body.trim(),
              subject: subject.trim() || null,
              recipient_name: recipient.trim() || null,
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink)]">
              Channel
              <select
                value={channel}
                onChange={(e) =>
                  setChannel(e.target.value as CommunicationChannel)
                }
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-sm"
                data-testid="comm-channel"
              >
                {(Object.keys(CHANNEL_LABEL) as CommunicationChannel[]).map(
                  (c) => (
                    <option key={c} value={c}>
                      {CHANNEL_LABEL[c]}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink)]">
              Direction
              <select
                value={direction}
                onChange={(e) =>
                  setDirection(e.target.value as "outbound" | "inbound")
                }
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-sm"
                data-testid="comm-direction"
              >
                <option value="outbound">Outbound (we sent / called)</option>
                <option value="inbound">Inbound (they sent / called)</option>
              </select>
            </label>
            <div className="flex flex-col gap-1">
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink)]">
                Recipient (optional)
                <input
                  type="text"
                  value={recipient}
                  aria-invalid={errors.recipient ? true : undefined}
                  onChange={(e) => {
                    setRecipient(e.target.value);
                    if (errors.recipient) {
                      setErrors((prev) => ({
                        ...prev,
                        recipient: meaningfulTextError(e.target.value, "Recipient", {
                          required: false,
                          minLength: 2,
                          maxLength: 255,
                        }),
                      }));
                    }
                  }}
                  placeholder="e.g. Rahul Sharma"
                  className="rounded-md border border-[var(--color-line)] px-3 py-2 text-sm"
                  data-testid="comm-recipient"
                />
              </label>
              {errors.recipient ? (
                <p
                  role="alert"
                  data-testid="comm-recipient-error"
                  className="text-xs text-[var(--color-danger-text)]"
                >
                  {errors.recipient}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink)]">
              Subject (optional)
              <input
                type="text"
                value={subject}
                aria-invalid={errors.subject ? true : undefined}
                onChange={(e) => {
                  setSubject(e.target.value);
                  if (errors.subject) {
                    setErrors((prev) => ({
                      ...prev,
                      subject: meaningfulTextError(e.target.value, "Subject", {
                        required: false,
                        minLength: 2,
                        maxLength: 400,
                      }),
                    }));
                  }
                }}
                placeholder="One-line summary"
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-sm"
                data-testid="comm-subject"
              />
            </label>
            {errors.subject ? (
              <p
                role="alert"
                data-testid="comm-subject-error"
                className="text-xs text-[var(--color-danger-text)]"
              >
                {errors.subject}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink)]">
              Body
              <textarea
                value={body}
                aria-invalid={errors.body ? true : undefined}
                onChange={(e) => {
                  setBody(e.target.value);
                  if (errors.body) {
                    setErrors((prev) => ({
                      ...prev,
                      body: meaningfulTextError(e.target.value, "Body", {
                        required: true,
                        minLength: 2,
                        maxLength: 20000,
                      }),
                    }));
                  }
                }}
                placeholder="What was discussed / said / agreed?"
                rows={4}
                required
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-sm"
                data-testid="comm-body"
              />
            </label>
            {errors.body ? (
              <p
                role="alert"
                data-testid="comm-body-error"
                className="text-xs text-[var(--color-danger-text)]"
              >
                {errors.body}
              </p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            {onCancel ? (
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                data-testid="comm-edit-cancel"
              >
                Cancel
              </Button>
            ) : null}
            <Button
              type="submit"
              disabled={submitting || !body.trim()}
              data-testid="comm-submit"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  {mode === "edit" ? "Saving…" : "Logging…"}
                </>
              ) : mode === "edit" ? (
                "Save changes"
              ) : (
                "Log"
              )}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
