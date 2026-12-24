"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckSquare,
  FileText,
  Inbox,
  Link2,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  MatterName,
  MatterPicker,
  OPERATIONAL_MATTER_STATUSES,
} from "@/components/app/MatterPicker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createInboundEmailAlias,
  fetchInboundEmailAliases,
  fetchInboundEmailEvents,
  updateInboundEmailAlias,
} from "@/lib/api/endpoints";
import {
  deleteInboundEmailAlias,
  reviewInboundEmailEvent,
  type InboundEmailEventAction,
} from "@/lib/api/inbound-email-actions";
import type {
  InboundEmailAliasRecord,
  InboundEmailEventRecord,
  Matter,
} from "@/lib/api/schemas";
import { formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { emailError, meaningfulTextError } from "@/lib/field-validation";

const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const EVENT_STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "new", label: "New" },
  { value: "linked_metadata", label: "Linked metadata" },
  { value: "content_import_requested", label: "Attachment import requested" },
  { value: "content_imported", label: "Content imported" },
  { value: "ignored", label: "Ignored" },
  { value: "rejected", label: "Rejected" },
  { value: "failed", label: "Failed" },
];

function matterBlockedReason(matter: Matter): string | null {
  return OPERATIONAL_MATTER_STATUSES.has(matter.status)
    ? null
    : "closed Matters cannot take new correspondence";
}

function parseListInput(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function validateAliasForm(input: {
  scope?: "tenant" | "matter";
  matterId?: string;
  sendersText: string;
  domainsText: string;
  retentionDays: string;
}): {
  errors: Record<string, string>;
  senders: string[];
  domains: string[];
  retention: number;
} {
  const errors: Record<string, string> = {};
  if (input.scope === "matter" && !input.matterId) {
    errors.matterId = "Select a matter for a matter-specific alias.";
  }

  const senders = parseListInput(input.sendersText).map((s) => s.toLowerCase());
  for (const sender of senders) {
    const err = emailError(sender, "Allowed sender", true);
    if (err) {
      errors.senders = `Invalid email address "${sender}". Enter comma-separated valid emails.`;
      break;
    }
  }

  const domains = parseListInput(input.domainsText).map((d) =>
    d.toLowerCase().replace(/^@+/, ""),
  );
  for (const domain of domains) {
    if (!DOMAIN_RE.test(domain)) {
      errors.domains = `Invalid domain "${domain}". Enter domains such as firm.in or court.gov.in.`;
      break;
    }
  }

  const retentionRaw = input.retentionDays.trim();
  const retention = Number(retentionRaw);
  if (!/^\d+$/.test(retentionRaw) || retention < 1 || retention > 3650) {
    errors.retention = "Retention days must be a whole number between 1 and 3650.";
  }

  return { errors, senders, domains, retention };
}

function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function eventStatusTone(status: string): "brand" | "success" | "warning" | "neutral" {
  if (status === "linked_metadata" || status === "content_imported") return "success";
  if (status === "content_import_requested" || status === "failed") return "warning";
  if (status === "ignored" || status === "rejected") return "neutral";
  return "brand";
}

export default function InboundEmailAdminPage() {
  const queryClient = useQueryClient();

  // Filters & target matter for inbound event review.
  const [eventStatusFilter, setEventStatusFilter] = useState("");
  const [eventMatterFilter, setEventMatterFilter] = useState("");
  const [actionMatterId, setActionMatterId] = useState("");
  const [actionMatterBlocked, setActionMatterBlocked] = useState<string | null>(null);
  const usableActionMatterId = actionMatterBlocked ? "" : actionMatterId;

  // Add Alias dialog state.
  const [addOpen, setAddOpen] = useState(false);
  const [addScope, setAddScope] = useState<"tenant" | "matter">("tenant");
  const [addMatterId, setAddMatterId] = useState("");
  const [addStatus, setAddStatus] = useState<"disabled" | "enabled">("disabled");
  const [addSenders, setAddSenders] = useState("");
  const [addDomains, setAddDomains] = useState("");
  const [addRetention, setAddRetention] = useState("30");
  const [addErrors, setAddErrors] = useState<Record<string, string>>({});

  // Edit Alias dialog state.
  const [editingAlias, setEditingAlias] = useState<InboundEmailAliasRecord | null>(null);
  const [editStatus, setEditStatus] = useState<"disabled" | "enabled">("disabled");
  const [editSenders, setEditSenders] = useState("");
  const [editDomains, setEditDomains] = useState("");
  const [editRetention, setEditRetention] = useState("30");
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

  // Delete Alias ConfirmDialog state.
  const [deletingAlias, setDeletingAlias] = useState<InboundEmailAliasRecord | null>(null);

  // Note / Task / Reject dialog state for inbound events.
  const [noteEvent, setNoteEvent] = useState<InboundEmailEventRecord | null>(null);
  const [noteBody, setNoteBody] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  const [taskEvent, setTaskEvent] = useState<InboundEmailEventRecord | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskError, setTaskError] = useState<string | null>(null);

  const [rejectingEvent, setRejectingEvent] = useState<InboundEmailEventRecord | null>(null);

  const aliasesQuery = useQuery({
    queryKey: ["inbound-email-aliases"],
    queryFn: fetchInboundEmailAliases,
  });

  const eventsQuery = useQuery({
    queryKey: ["inbound-email-events", eventStatusFilter, eventMatterFilter],
    queryFn: () =>
      fetchInboundEmailEvents({
        status: eventStatusFilter || undefined,
        matterId: eventMatterFilter || undefined,
        limit: 50,
      }),
  });

  const createMutation = useMutation({
    mutationFn: (input: {
      matterId?: string | null;
      status: "disabled" | "enabled";
      allowedSenders: string[];
      allowedDomains: string[];
      retentionDays: number;
    }) => createInboundEmailAlias(input),
    onSuccess: () => {
      toast.success("Inbound email alias created.");
      setAddOpen(false);
      setAddScope("tenant");
      setAddMatterId("");
      setAddStatus("disabled");
      setAddSenders("");
      setAddDomains("");
      setAddRetention("30");
      setAddErrors({});
      void queryClient.invalidateQueries({ queryKey: ["inbound-email-aliases"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not create alias.")),
  });

  const updateMutation = useMutation({
    mutationFn: (input: {
      aliasId: string;
      status?: "enabled" | "disabled";
      allowedSenders?: string[];
      allowedDomains?: string[];
      retentionDays?: number;
    }) => updateInboundEmailAlias(input),
    onSuccess: () => {
      toast.success("Inbound email alias updated.");
      setEditingAlias(null);
      setEditErrors({});
      void queryClient.invalidateQueries({ queryKey: ["inbound-email-aliases"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not update alias.")),
  });

  const reviewEventMutation = useMutation({
    mutationFn: (input: {
      eventId: string;
      action: InboundEmailEventAction;
      matterId?: string | null;
      noteBody?: string | null;
      taskTitle?: string | null;
      taskDescription?: string | null;
    }) => reviewInboundEmailEvent(input),
    onSuccess: (_, variables) => {
      const labelByAction: Record<InboundEmailEventAction, string> = {
        link_to_matter: "Inbound email linked to matter.",
        create_note: "Matter note created from inbound email.",
        create_task: "Matter task created from inbound email.",
        request_attachment_import: "Attachment import requested.",
        ignore: "Inbound email ignored.",
        reject: "Inbound email rejected.",
      };
      toast.success(labelByAction[variables.action]);
      setNoteEvent(null);
      setTaskEvent(null);
      void queryClient.invalidateQueries({ queryKey: ["inbound-email-events"] });
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not apply review action to inbound email.")),
  });

  const aliases = aliasesQuery.data?.aliases ?? [];
  const events = eventsQuery.data?.events ?? [];

  const submitAddAlias = () => {
    const { errors, senders, domains, retention } = validateAliasForm({
      scope: addScope,
      matterId: addMatterId,
      sendersText: addSenders,
      domainsText: addDomains,
      retentionDays: addRetention,
    });
    setAddErrors(errors);
    if (Object.keys(errors).length > 0) return;
    createMutation.mutate({
      matterId: addScope === "matter" ? addMatterId : null,
      status: addStatus,
      allowedSenders: senders,
      allowedDomains: domains,
      retentionDays: retention,
    });
  };

  const openEditAlias = (alias: InboundEmailAliasRecord) => {
    setEditingAlias(alias);
    setEditStatus(alias.status);
    setEditSenders(alias.allowed_senders.join(", "));
    setEditDomains(alias.allowed_domains.join(", "));
    setEditRetention(String(alias.retention_days));
    setEditErrors({});
  };

  const submitEditAlias = () => {
    if (!editingAlias) return;
    const { errors, senders, domains, retention } = validateAliasForm({
      sendersText: editSenders,
      domainsText: editDomains,
      retentionDays: editRetention,
    });
    setEditErrors(errors);
    if (Object.keys(errors).length > 0) return;
    updateMutation.mutate({
      aliasId: editingAlias.id,
      status: editStatus,
      allowedSenders: senders,
      allowedDomains: domains,
      retentionDays: retention,
    });
  };

  const resolveEventMatterId = (event: InboundEmailEventRecord): string | null =>
    usableActionMatterId || event.linked_matter_id || event.matched_matter_id || null;

  const openCreateNote = (event: InboundEmailEventRecord) => {
    setNoteEvent(event);
    setNoteBody(
      event.snippet?.trim()
        ? `Inbound email: ${event.subject || "(no subject)"}\n\n${event.snippet}`
        : `Inbound email: ${event.subject || "(no subject)"}`,
    );
    setNoteError(null);
  };

  const submitCreateNote = () => {
    if (!noteEvent) return;
    const matterId = resolveEventMatterId(noteEvent);
    if (!matterId) {
      setNoteError("Choose a target matter above before creating a note.");
      return;
    }
    const err = meaningfulTextError(noteBody, "Note body", {
      required: true,
      minLength: 2,
      maxLength: 4000,
    });
    if (err) {
      setNoteError(err);
      return;
    }
    reviewEventMutation.mutate({
      eventId: noteEvent.id,
      action: "create_note",
      matterId,
      noteBody: noteBody.trim(),
    });
  };

  const openCreateTask = (event: InboundEmailEventRecord) => {
    setTaskEvent(event);
    setTaskTitle(event.subject?.trim() || "Review inbound email");
    setTaskDescription(event.snippet?.trim() || "");
    setTaskError(null);
  };

  const submitCreateTask = () => {
    if (!taskEvent) return;
    const matterId = resolveEventMatterId(taskEvent);
    if (!matterId) {
      setTaskError("Choose a target matter above before creating a task.");
      return;
    }
    const err = meaningfulTextError(taskTitle, "Task title", {
      required: true,
      minLength: 2,
      maxLength: 255,
    });
    if (err) {
      setTaskError(err);
      return;
    }
    reviewEventMutation.mutate({
      eventId: taskEvent.id,
      action: "create_task",
      matterId,
      taskTitle: taskTitle.trim(),
      taskDescription: taskDescription.trim() || null,
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Admin"
        title="Inbound email"
        description="Configure tenant and matter forwarding aliases, sender allowlists, and review incoming email events."
        actions={
          <Button
            type="button"
            data-testid="add-inbound-alias-btn"
            onClick={() => {
              setAddErrors({});
              setAddOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Add alias
          </Button>
        }
      />

      {aliasesQuery.isPending ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      ) : aliasesQuery.isError ? (
        <QueryErrorState
          title="Could not load aliases"
          error={aliasesQuery.error}
          onRetry={aliasesQuery.refetch}
        />
      ) : aliases.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="No aliases"
          description="Create a tenant or matter inbound email alias to start receiving case correspondence."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Tenant &amp; matter aliases</CardTitle>
            <CardDescription>
              Forward case emails to these addresses. Aliases are disabled by default until enabled.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {aliases.map((alias) => (
              <div
                key={alias.id}
                data-testid={`inbound-alias-row-${alias.id}`}
                className="grid gap-3 border-b border-[var(--color-line)] px-4 py-3.5 last:border-b-0 lg:grid-cols-[1fr_auto]"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all tabular-nums text-sm font-medium text-[var(--color-ink)]">
                      {alias.alias_address}
                    </span>
                    <Badge tone={alias.status === "enabled" ? "success" : "neutral"}>
                      {codeLabel(alias.status)}
                    </Badge>
                    <Badge tone="neutral">{codeLabel(alias.alias_type)}</Badge>
                  </div>
                  {alias.matter_id ? (
                    <div className="text-xs text-[var(--color-ink-2)]">
                      Matter: <MatterName matterId={alias.matter_id} />
                    </div>
                  ) : null}
                  <div className="text-xs text-[var(--color-mute)]">
                    {codeLabel(alias.spam_security_status)} · Retention {alias.retention_days} days
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-mute)]">
                    <span>
                      Allowed senders:{" "}
                      {alias.allowed_senders.length > 0
                        ? alias.allowed_senders.join(", ")
                        : "Any sender"}
                    </span>
                    <span>
                      Allowed domains:{" "}
                      {alias.allowed_domains.length > 0
                        ? alias.allowed_domains.join(", ")
                        : "Any domain"}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid={`edit-alias-${alias.id}`}
                    onClick={() => openEditAlias(alias)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={updateMutation.isPending}
                    data-testid={`toggle-alias-${alias.id}`}
                    onClick={() =>
                      updateMutation.mutate({
                        aliasId: alias.id,
                        status: alias.status === "enabled" ? "disabled" : "enabled",
                      })
                    }
                  >
                    {alias.status === "enabled" ? "Disable" : "Enable"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid={`delete-alias-${alias.id}`}
                    onClick={() => setDeletingAlias(alias)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    Delete
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Inbound events</CardTitle>
          <CardDescription>
            Filter and review incoming emails. Link metadata to a matter, create notes or tasks,
            request attachment import, ignore, or reject.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="min-w-0">
              <Label htmlFor="inbound-event-status-filter">Filter by status</Label>
              <select
                id="inbound-event-status-filter"
                className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={eventStatusFilter}
                onChange={(event) => setEventStatusFilter(event.target.value)}
              >
                {EVENT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <MatterPicker
                id="inbound-event-matter-filter"
                label="Filter by matter"
                searchLabel="Search matters to filter inbound events"
                value={eventMatterFilter}
                onChange={(next) => setEventMatterFilter(next)}
              />
            </div>
            <div className="min-w-0">
              <MatterPicker
                id="inbound-event-action-matter"
                label="Target matter for actions"
                searchLabel="Search matters for inbound event actions"
                value={actionMatterId}
                disabledReason={matterBlockedReason}
                error={
                  actionMatterBlocked
                    ? `This Matter cannot be used: ${actionMatterBlocked}.`
                    : null
                }
                onChange={(next, matter) => {
                  setActionMatterId(next);
                  setActionMatterBlocked(matter ? matterBlockedReason(matter) : null);
                }}
              />
            </div>
          </div>

          {eventsQuery.isPending ? (
            <Skeleton className="h-16 w-full" />
          ) : eventsQuery.isError ? (
            <QueryErrorState
              title="Could not load inbound events"
              error={eventsQuery.error}
              onRetry={eventsQuery.refetch}
            />
          ) : events.length === 0 ? (
            <div className="rounded-md border border-[var(--color-line)] p-4 text-sm text-[var(--color-mute)]">
              No inbound events match the selected filters.
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]">
              {events.map((event) => {
                const targetMatter = resolveEventMatterId(event);
                const busy = reviewEventMutation.isPending;
                return (
                  <div
                    key={event.id}
                    data-testid={`inbound-event-row-${event.id}`}
                    className="space-y-3 p-4 text-sm"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--color-ink)]">
                            {event.subject || "(no subject)"}
                          </span>
                          <Badge tone={eventStatusTone(event.status)}>
                            {event.status.replaceAll("_", " ")}
                          </Badge>
                          <Badge tone="neutral">{codeLabel(event.provider)}</Badge>
                        </div>
                        <div className="text-xs text-[var(--color-mute)]">
                          From: {event.from_display || "Unknown sender"} · Received:{" "}
                          {formatLegalDateTime(event.received_at)}
                        </div>
                        {event.to_addresses.length > 0 ? (
                          <div className="text-xs text-[var(--color-mute)]">
                            To: {event.to_addresses.join(", ")}
                          </div>
                        ) : null}
                        <div className="text-xs text-[var(--color-mute)]">
                          Matter:{" "}
                          <MatterName
                            matterId={event.linked_matter_id ?? event.matched_matter_id}
                            fallback="unlinked"
                          />
                        </div>
                      </div>
                    </div>

                    {event.snippet ? (
                      <p className="whitespace-pre-line text-sm text-[var(--color-ink-2)]">
                        {event.snippet}
                      </p>
                    ) : null}

                    {event.attachment_metadata.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-ink-2)]">
                        <Paperclip className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                        {event.attachment_metadata.map((att, index) => {
                          const filename =
                            typeof att.filename === "string" && att.filename.trim()
                              ? att.filename
                              : "attachment";
                          const sizeBytes =
                            typeof att.size_bytes === "number" && Number.isFinite(att.size_bytes)
                              ? att.size_bytes
                              : null;
                          return (
                            <span
                              key={`${event.id}-att-${index}`}
                              className="rounded border border-[var(--color-line)] bg-[var(--color-bg)] px-2 py-0.5"
                            >
                              {filename}
                              {sizeBytes ? ` (${formatSize(sizeBytes)})` : ""}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}

                    {event.redacted_failure_reason ? (
                      <p className="text-xs text-[var(--color-warning-800)]">{event.redacted_failure_reason}</p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || !targetMatter}
                        data-testid={`event-link-${event.id}`}
                        onClick={() =>
                          reviewEventMutation.mutate({
                            eventId: event.id,
                            action: "link_to_matter",
                            matterId: targetMatter,
                          })
                        }
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden />
                        Link to matter
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || !targetMatter}
                        data-testid={`event-note-${event.id}`}
                        onClick={() => openCreateNote(event)}
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden />
                        Create note
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || !targetMatter}
                        data-testid={`event-task-${event.id}`}
                        onClick={() => openCreateTask(event)}
                      >
                        <CheckSquare className="h-3.5 w-3.5" aria-hidden />
                        Create task
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || !targetMatter}
                        data-testid={`event-import-${event.id}`}
                        onClick={() =>
                          reviewEventMutation.mutate({
                            eventId: event.id,
                            action: "request_attachment_import",
                            matterId: targetMatter,
                          })
                        }
                      >
                        <Paperclip className="h-3.5 w-3.5" aria-hidden />
                        Request attachment import
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        data-testid={`event-ignore-${event.id}`}
                        onClick={() =>
                          reviewEventMutation.mutate({
                            eventId: event.id,
                            action: "ignore",
                          })
                        }
                      >
                        Ignore
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        data-testid={`event-reject-${event.id}`}
                        onClick={() => setRejectingEvent(event)}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Alias Dialog */}
      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          if (!open && !createMutation.isPending) {
            setAddOpen(false);
            setAddErrors({});
          }
        }}
      >
        <DialogContent className="sm:max-w-lg" data-testid="add-alias-dialog">
          <DialogHeader>
            <DialogTitle>Add inbound email alias</DialogTitle>
            <DialogDescription>
              Create a workspace-wide tenant alias or a dedicated matter alias with optional sender
              restrictions.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <Label htmlFor="add-alias-scope">Alias type</Label>
              <select
                id="add-alias-scope"
                className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={addScope}
                onChange={(event) => {
                  setAddScope(event.target.value as "tenant" | "matter");
                  setAddErrors((prev) => ({ ...prev, matterId: "" }));
                }}
              >
                <option value="tenant">Tenant alias (workspace-wide)</option>
                <option value="matter">Matter alias (matter-specific)</option>
              </select>
            </div>
            {addScope === "matter" ? (
              <div>
                <MatterPicker
                  id="add-alias-matter"
                  label="Matter"
                  searchLabel="Search matters for inbound alias"
                  value={addMatterId}
                  error={addErrors.matterId || null}
                  onChange={(next) => {
                    setAddMatterId(next);
                    setAddErrors((prev) => ({ ...prev, matterId: "" }));
                  }}
                />
              </div>
            ) : null}
            <div>
              <Label htmlFor="add-alias-status">Initial status</Label>
              <select
                id="add-alias-status"
                className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={addStatus}
                onChange={(event) => setAddStatus(event.target.value as "disabled" | "enabled")}
              >
                <option value="disabled">Disabled</option>
                <option value="enabled">Enabled</option>
              </select>
            </div>
            <div>
              <Label htmlFor="add-alias-senders">Allowed senders (optional)</Label>
              <Input
                id="add-alias-senders"
                className="mt-1"
                placeholder="counsel@firm.in, clerk@court.in"
                value={addSenders}
                onChange={(event) => {
                  setAddSenders(event.target.value);
                  setAddErrors((prev) => ({ ...prev, senders: "" }));
                }}
              />
              {addErrors.senders ? (
                <p className="mt-1 text-xs text-[var(--color-danger)]">{addErrors.senders}</p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="add-alias-domains">Allowed domains (optional)</Label>
              <Input
                id="add-alias-domains"
                className="mt-1"
                placeholder="firm.in, chambers.org"
                value={addDomains}
                onChange={(event) => {
                  setAddDomains(event.target.value);
                  setAddErrors((prev) => ({ ...prev, domains: "" }));
                }}
              />
              {addErrors.domains ? (
                <p className="mt-1 text-xs text-[var(--color-danger)]">{addErrors.domains}</p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="add-alias-retention">Retention (days)</Label>
              <Input
                id="add-alias-retention"
                className="mt-1"
                inputMode="numeric"
                value={addRetention}
                onChange={(event) => {
                  setAddRetention(event.target.value);
                  setAddErrors((prev) => ({ ...prev, retention: "" }));
                }}
              />
              {addErrors.retention ? (
                <p className="mt-1 text-xs text-[var(--color-danger)]">{addErrors.retention}</p>
              ) : null}
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={createMutation.isPending}
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={createMutation.isPending}
              data-testid="add-alias-submit"
              onClick={submitAddAlias}
            >
              {createMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : null}
              Create alias
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Alias Dialog */}
      <Dialog
        open={Boolean(editingAlias)}
        onOpenChange={(open) => {
          if (!open && !updateMutation.isPending) {
            setEditingAlias(null);
            setEditErrors({});
          }
        }}
      >
        <DialogContent className="sm:max-w-lg" data-testid="edit-alias-dialog">
          <DialogHeader>
            <DialogTitle>Edit inbound email alias</DialogTitle>
            <DialogDescription>
              Update access controls and retention for {editingAlias?.alias_address ?? "alias"}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <Label htmlFor="edit-alias-status">Status</Label>
              <select
                id="edit-alias-status"
                className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={editStatus}
                onChange={(event) => setEditStatus(event.target.value as "disabled" | "enabled")}
              >
                <option value="disabled">Disabled</option>
                <option value="enabled">Enabled</option>
              </select>
            </div>
            <div>
              <Label htmlFor="edit-alias-senders">Allowed senders</Label>
              <Input
                id="edit-alias-senders"
                className="mt-1"
                placeholder="Leave blank to allow any sender"
                value={editSenders}
                onChange={(event) => {
                  setEditSenders(event.target.value);
                  setEditErrors((prev) => ({ ...prev, senders: "" }));
                }}
              />
              {editErrors.senders ? (
                <p className="mt-1 text-xs text-[var(--color-danger)]">{editErrors.senders}</p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="edit-alias-domains">Allowed domains</Label>
              <Input
                id="edit-alias-domains"
                className="mt-1"
                placeholder="Leave blank to allow any domain"
                value={editDomains}
                onChange={(event) => {
                  setEditDomains(event.target.value);
                  setEditErrors((prev) => ({ ...prev, domains: "" }));
                }}
              />
              {editErrors.domains ? (
                <p className="mt-1 text-xs text-[var(--color-danger)]">{editErrors.domains}</p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="edit-alias-retention">Retention (days)</Label>
              <Input
                id="edit-alias-retention"
                className="mt-1"
                inputMode="numeric"
                value={editRetention}
                onChange={(event) => {
                  setEditRetention(event.target.value);
                  setEditErrors((prev) => ({ ...prev, retention: "" }));
                }}
              />
              {editErrors.retention ? (
                <p className="mt-1 text-xs text-[var(--color-danger)]">{editErrors.retention}</p>
              ) : null}
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={updateMutation.isPending}
              onClick={() => setEditingAlias(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={updateMutation.isPending}
              data-testid="edit-alias-submit"
              onClick={submitEditAlias}
            >
              {updateMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : null}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Note Dialog */}
      <Dialog
        open={Boolean(noteEvent)}
        onOpenChange={(open) => {
          if (!open && !reviewEventMutation.isPending) {
            setNoteEvent(null);
            setNoteError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md" data-testid="inbound-create-note-dialog">
          <DialogHeader>
            <DialogTitle>Create matter note</DialogTitle>
            <DialogDescription>
              Log a note on the target matter from &ldquo;{noteEvent?.subject || "(no subject)"}&rdquo;.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="inbound-note-body">Note body</Label>
            <textarea
              id="inbound-note-body"
              rows={4}
              className="w-full rounded-md border border-[var(--color-line)] bg-white p-2.5 text-sm"
              value={noteBody}
              onChange={(event) => {
                setNoteBody(event.target.value);
                setNoteError(null);
              }}
            />
            {noteError ? <p className="text-xs text-[var(--color-danger)]">{noteError}</p> : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={reviewEventMutation.isPending}
              onClick={() => setNoteEvent(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={reviewEventMutation.isPending}
              data-testid="inbound-create-note-submit"
              onClick={submitCreateNote}
            >
              Create note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Task Dialog */}
      <Dialog
        open={Boolean(taskEvent)}
        onOpenChange={(open) => {
          if (!open && !reviewEventMutation.isPending) {
            setTaskEvent(null);
            setTaskError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md" data-testid="inbound-create-task-dialog">
          <DialogHeader>
            <DialogTitle>Create matter task</DialogTitle>
            <DialogDescription>
              Create a follow-up task from &ldquo;{taskEvent?.subject || "(no subject)"}&rdquo;.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label htmlFor="inbound-task-title">Task title</Label>
              <Input
                id="inbound-task-title"
                className="mt-1"
                value={taskTitle}
                onChange={(event) => {
                  setTaskTitle(event.target.value);
                  setTaskError(null);
                }}
              />
            </div>
            <div>
              <Label htmlFor="inbound-task-description">Description (optional)</Label>
              <textarea
                id="inbound-task-description"
                rows={3}
                className="mt-1 w-full rounded-md border border-[var(--color-line)] bg-white p-2.5 text-sm"
                value={taskDescription}
                onChange={(event) => setTaskDescription(event.target.value)}
              />
            </div>
            {taskError ? <p className="text-xs text-[var(--color-danger)]">{taskError}</p> : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={reviewEventMutation.isPending}
              onClick={() => setTaskEvent(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={reviewEventMutation.isPending}
              data-testid="inbound-create-task-submit"
              onClick={submitCreateTask}
            >
              Create task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Alias ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(deletingAlias)}
        onOpenChange={(open) => {
          if (!open) setDeletingAlias(null);
        }}
        title={
          deletingAlias
            ? `Delete inbound alias "${deletingAlias.alias_address}"?`
            : "Delete inbound alias?"
        }
        description="Emails sent to this address will no longer be accepted. Existing inbound events remain in the audit log."
        confirmLabel="Delete alias"
        pendingLabel="Deleting…"
        errorFallback="Could not delete inbound email alias."
        testId="delete-alias-confirm-dialog"
        onConfirm={async () => {
          if (!deletingAlias) return;
          await deleteInboundEmailAlias(deletingAlias.id);
          await queryClient.invalidateQueries({ queryKey: ["inbound-email-aliases"] });
          toast.success("Inbound email alias deleted.");
        }}
      />

      {/* Reject Event ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(rejectingEvent)}
        onOpenChange={(open) => {
          if (!open) setRejectingEvent(null);
        }}
        title={
          rejectingEvent
            ? `Reject inbound email "${rejectingEvent.subject || "(no subject)"}"?`
            : "Reject inbound email?"
        }
        description="Marks this inbound email event as rejected so it is excluded from active triage."
        confirmLabel="Reject email"
        pendingLabel="Rejecting…"
        errorFallback="Could not reject inbound email."
        testId="reject-event-confirm-dialog"
        onConfirm={async () => {
          if (!rejectingEvent) return;
          await reviewEventMutation.mutateAsync({
            eventId: rejectingEvent.id,
            action: "reject",
          });
        }}
      />
    </div>
  );
}
