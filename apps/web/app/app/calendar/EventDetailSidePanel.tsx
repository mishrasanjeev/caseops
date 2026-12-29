"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  MapPin,
  UserCheck,
  Video,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip } from "@/components/ui/Tooltip";
import { apiErrorMessage } from "@/lib/api/config";
import {
  deleteHearingFromGoogleCalendar,
  fetchCalendarEventDetail,
  previewCalendarSync,
  syncDeadlineToGoogleCalendar,
  syncDeadlineToOutlook,
  syncHearingToGoogleCalendar,
  syncHearingToOutlook,
  syncTaskToGoogleCalendar,
  syncTaskToOutlook,
  updateCalendarEvent,
} from "@/lib/api/endpoints";
import type { CalendarEventRecord, CalendarSyncPreviewResponse } from "@/lib/api/schemas";
import { DISPLAY_META, displayTypeForEvent } from "@/lib/calendar/display";
import { cn } from "@/lib/cn";
import { formatLegalDate, formatLegalDateTime, hearingTimeLabel } from "@/lib/dates";
import {
  CALENDAR_SYNC_STATUS_LABELS,
  enumLabel,
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_STATUS_LABELS,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "@/lib/display-labels";
import { externalHref, internalAppHref } from "@/lib/safe-href";

import { deepLinkForCalendarEvent } from "./AgendaView";

export function EventDetailSidePanel({
  event,
  onClose,
}: {
  event: CalendarEventRecord | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const detailQuery = useQuery({
    queryKey: ["calendar", "event-detail", event?.id ?? null],
    queryFn: () => fetchCalendarEventDetail(event!.id),
    enabled: Boolean(event),
  });

  const detail = detailQuery.data;
  const activeEvent = detail?.event ?? event;

  const [editDate, setEditDate] = useState("");
  const [editAssignee, setEditAssignee] = useState("");
  const [editStatus, setEditStatus] = useState("");
  const [editReason, setEditReason] = useState("");
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [syncConfirm, setSyncConfirm] = useState<{
    provider: "google_calendar" | "outlook";
    operation: "upsert" | "delete";
    preview: CalendarSyncPreviewResponse;
  } | null>(null);

  useEffect(() => {
    setSaveMessage(null);
    setEditReason("");
  }, [activeEvent?.id]);

  useEffect(() => {
    if (!activeEvent) return;
    setEditDate(activeEvent.occurs_on);
    setEditAssignee(activeEvent.assignee_membership_id ?? "");
    setEditStatus(activeEvent.status ?? "");
  }, [activeEvent?.id, activeEvent?.occurs_on, activeEvent?.assignee_membership_id, activeEvent?.status]);

  const updateMutation = useMutation({
    mutationFn: updateCalendarEvent,
    onSuccess: (updated) => {
      setSaveMessage("Saved directly to the source record.");
      setEditReason("");
      queryClient.setQueryData(["calendar", "event-detail", updated.event.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      void queryClient.invalidateQueries({ queryKey: ["matters"] });
      void queryClient.invalidateQueries({ queryKey: ["today"] });
      if (
        updated.event.matter_id &&
        !updated.event.matter_id.startsWith("ip-docket:") &&
        !updated.event.matter_id.startsWith("notice:")
      ) {
        void queryClient.invalidateQueries({
          queryKey: ["matter", updated.event.matter_id, "next-action"],
        });
      }
    },
    onError: (err) => setSaveMessage(apiErrorMessage(err, "Could not save event changes.")),
  });

  const previewSyncMutation = useMutation({
    mutationFn: (vars: { provider: "google_calendar" | "outlook"; operation: "upsert" | "delete" }) =>
      previewCalendarSync({
        provider: vars.provider,
        eventId: activeEvent?.id ?? null,
        operation: vars.operation,
      }),
    onSuccess: (preview, vars) => {
      setSyncConfirm({ provider: vars.provider, operation: vars.operation, preview });
    },
    onError: (err) => setSaveMessage(apiErrorMessage(err, "Could not preview calendar sync.")),
  });

  const executeExternalSync = async (
    provider: "google_calendar" | "outlook",
    operation: "upsert" | "delete",
  ) => {
    if (!activeEvent || !activeEvent.source_id) return;
    if (operation === "delete") {
      if (provider === "google_calendar" && activeEvent.kind === "hearing") {
        await deleteHearingFromGoogleCalendar(activeEvent.source_id);
      }
    } else if (provider === "google_calendar") {
      if (activeEvent.kind === "hearing") await syncHearingToGoogleCalendar(activeEvent.source_id);
      else if (activeEvent.kind === "task") await syncTaskToGoogleCalendar(activeEvent.source_id);
      else await syncDeadlineToGoogleCalendar(activeEvent.source_id);
    } else {
      if (activeEvent.kind === "hearing") await syncHearingToOutlook(activeEvent.source_id);
      else if (activeEvent.kind === "task") await syncTaskToOutlook(activeEvent.source_id);
      else await syncDeadlineToOutlook(activeEvent.source_id);
    }
    setSaveMessage(
      operation === "delete"
        ? "External calendar event cancelled."
        : `Synced to ${provider === "google_calendar" ? "Google Calendar" : "Outlook"}.`,
    );
    void queryClient.invalidateQueries({ queryKey: ["calendar", "event-detail", activeEvent.id] });
    void queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
  };

  if (!event || !activeEvent) return null;

  const meta = DISPLAY_META[displayTypeForEvent(activeEvent)];
  const Icon = meta.icon;
  const matterUrl =
    internalAppHref(detail?.matter_url) ??
    (activeEvent.matter_id.startsWith("ip-docket:") && activeEvent.ip_docket_id
      ? `/app/ip?docket=${encodeURIComponent(activeEvent.ip_docket_id)}`
      : activeEvent.matter_id.startsWith("notice:")
        ? "/app/notices"
        : `/app/matters/${activeEvent.matter_id}`);
  const sourceUrl = internalAppHref(detail?.source_url) ?? deepLinkForCalendarEvent(activeEvent);
  const statusOptions =
    activeEvent.kind === "hearing"
      ? [
          { value: "scheduled", label: "Scheduled" },
          { value: "adjourned", label: "Adjourned / postponed" },
          { value: "completed", label: "Completed" },
          { value: "cancelled", label: "Cancelled" },
        ]
      : activeEvent.kind === "task"
        ? [
            { value: "todo", label: "To do" },
            { value: "in_progress", label: "In progress" },
            { value: "blocked", label: "Blocked" },
            { value: "completed", label: "Completed" },
          ]
        : [
            { value: "open", label: "Open" },
            { value: "done", label: "Completed" },
            { value: "cancelled", label: "Cancelled" },
          ];

  const handleSave = () => {
    const patch: Parameters<typeof updateCalendarEvent>[0] = {
      eventId: activeEvent.id,
      reason: editReason.trim() || undefined,
    };
    if (editDate && editDate !== activeEvent.occurs_on) {
      patch.occurs_on = editDate;
    }
    if (editStatus && editStatus !== (activeEvent.status ?? "")) {
      patch.status = editStatus;
    }
    if (editAssignee !== (activeEvent.assignee_membership_id ?? "")) {
      if (editAssignee === "") patch.clear_assignee = true;
      else patch.assignee_membership_id = editAssignee;
    }
    updateMutation.mutate(patch);
  };

  return (
    <>
      <DialogPrimitive.Root open={Boolean(event)} onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[oklch(0.22_0.03_265/0.35)]" />
          <DialogPrimitive.Content
            data-testid="calendar-event-side-panel"
            aria-label={`Event details: ${activeEvent.title}`}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-line-2)] bg-white shadow-2xl focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line-2)] px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      "inline-flex h-5 w-5 items-center justify-center rounded-full text-white",
                      meta.dot,
                    )}
                  >
                    <Icon className="h-3 w-3" aria-hidden />
                  </span>
                  <span className="text-xs font-semibold text-[var(--color-ink-2)]">
                    {meta.label}
                  </span>
                  {activeEvent.status ? (
                    <span className="rounded bg-[var(--color-line-1)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-ink-2)]">
                      {enumLabel(activeEvent.status, TASK_STATUS_LABELS)}
                    </span>
                  ) : null}
                  {activeEvent.priority ? (
                    <span className="rounded border border-[var(--color-line-2)] px-1.5 py-0.5 text-xs text-[var(--color-mute)]">
                      {enumLabel(activeEvent.priority, PRIORITY_LABELS)}
                    </span>
                  ) : null}
                </div>
                <DialogPrimitive.Title className="mt-1.5 text-base font-semibold leading-snug text-[var(--color-ink)]">
                  {activeEvent.title}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-0.5 text-xs text-[var(--color-mute)]">
                  {activeEvent.matter_code} · {activeEvent.matter_title}
                </DialogPrimitive.Description>
              </div>
              <Tooltip label="Close event details">
                <DialogPrimitive.Close
                  aria-label="Close event details"
                  data-testid="calendar-event-side-panel-close"
                  className="rounded-md p-1.5 text-[var(--color-mute)] hover:bg-[var(--color-line-1)] hover:text-[var(--color-ink)]"
                >
                  <X className="h-4 w-4" aria-hidden />
                </DialogPrimitive.Close>
              </Tooltip>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
              {/* Direct links to Matter & Source tab */}
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={matterUrl}
                  data-testid="calendar-event-open-matter"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  Open matter
                </Link>
                {sourceUrl !== matterUrl ? (
                  <Link
                    href={sourceUrl}
                    data-testid="calendar-event-open-source"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
                  >
                    Open source record
                  </Link>
                ) : (
                  <Link
                    href={sourceUrl}
                    data-testid="calendar-event-open-source"
                    className="sr-only"
                  >
                    Open source record
                  </Link>
                )}
              </div>

              {/* Structured metadata grid */}
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--color-line-2)] bg-[var(--color-bg-2)]/50 p-3">
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Date &amp; time</dt>
                  <dd className="mt-0.5 flex items-center gap-1 font-medium text-[var(--color-ink)]">
                    <CalendarDays className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                    {formatLegalDate(activeEvent.occurs_on)}
                    {hearingTimeLabel(activeEvent) ? ` · ${hearingTimeLabel(activeEvent)}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Matter / Case no.</dt>
                  <dd className="mt-0.5 font-medium text-[var(--color-ink)]">
                    <span className="tabular-nums">{activeEvent.matter_code}</span>
                    {activeEvent.case_number ? ` · ${activeEvent.case_number}` : ""}
                  </dd>
                </div>
                {activeEvent.client_name ? (
                  <div>
                    <dt className="text-xs text-[var(--color-mute)]">Client</dt>
                    <dd className="mt-0.5 font-medium text-[var(--color-ink)]">
                      {activeEvent.client_name}
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Court / Forum</dt>
                  <dd className="mt-0.5 flex items-start gap-1 font-medium text-[var(--color-ink)]">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-mute)]" aria-hidden />
                    <span>
                      {activeEvent.court_identity ??
                        activeEvent.court_label ??
                        detail?.location_text ??
                        "—"}
                      {detail?.judge_name ? ` · ${detail.judge_name}` : ""}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Owner</dt>
                  <dd className="mt-0.5 font-medium text-[var(--color-ink)]">
                    {activeEvent.owner_name ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Assignee</dt>
                  <dd className="mt-0.5 flex items-center gap-1 font-medium text-[var(--color-ink)]">
                    <UserCheck className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                    {activeEvent.assignee_name ?? "Unassigned"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Reminder</dt>
                  <dd className="mt-0.5 flex items-center gap-1 font-medium text-[var(--color-ink)]">
                    <Bell className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                    {activeEvent.reminder_summary ?? "Workspace reminder defaults"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--color-mute)]">Source</dt>
                  <dd className="mt-0.5 font-medium text-[var(--color-ink)]">
                    {activeEvent.source_label ?? enumLabel(activeEvent.source_type ?? activeEvent.kind)}
                  </dd>
                </div>
                {(() => {
                  const vcHref = externalHref(detail?.meeting_url);
                  if (!vcHref || !vcHref.startsWith("https://")) return null;
                  return (
                    <div className="col-span-2 border-t border-[var(--color-line-2)] pt-2">
                      <dt className="text-xs text-[var(--color-mute)]">Video conferencing</dt>
                      <dd className="mt-1">
                        <a
                          href={vcHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="calendar-event-vc-link"
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-brand-200)] bg-[var(--color-brand-50)] px-2.5 py-1 text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-brand-100)]"
                        >
                          <Video className="h-3.5 w-3.5" aria-hidden />
                          Join virtual hearing
                          <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      </dd>
                    </div>
                  );
                })()}
              </dl>

              {/* Source passage & document link */}
              {activeEvent.source_excerpt || detail?.source_document_url ? (
                <div
                  className="rounded-lg border border-[var(--color-line-2)] p-3"
                  data-testid="calendar-event-source-section"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold text-[var(--color-ink)]">
                    <span className="inline-flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5" aria-hidden />
                      Source passage
                      {activeEvent.source_page ? ` (Page ${activeEvent.source_page})` : ""}
                    </span>
                    {internalAppHref(detail?.source_document_url) ? (
                      <Link
                        href={internalAppHref(detail?.source_document_url) ?? "/app/calendar"}
                        className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                      >
                        Open source
                      </Link>
                    ) : null}
                  </div>
                  {activeEvent.source_excerpt ? (
                    <p className="mt-1.5 whitespace-pre-wrap text-xs text-[var(--color-ink-2)]">
                      “{activeEvent.source_excerpt}”
                    </p>
                  ) : null}
                </div>
              ) : null}

              {detail?.notes ? (
                <div>
                  <h3 className="font-semibold text-[var(--color-ink)]">Notes</h3>
                  <p className="mt-1 whitespace-pre-wrap text-[var(--color-ink-2)]">
                    {detail.notes}
                  </p>
                </div>
              ) : null}

              {/* Inline source-of-truth update (date, assignee, status) */}
              {activeEvent.can_edit !== false ? (
                <div
                  className="space-y-2.5 rounded-lg border border-[var(--color-line-2)] p-3"
                  data-testid="calendar-event-edit-section"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-[var(--color-ink)]">
                      Update source record
                    </h3>
                    <span className="text-xs text-[var(--color-mute)]">
                      Updates original record in place
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="calendar-panel-date"
                        className="text-xs font-medium text-[var(--color-mute)]"
                      >
                        Date
                      </label>
                      <DateInput
                        id="calendar-panel-date"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                      />
                    </div>
                    <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
                      Status
                      <select
                        aria-label="Event status"
                        data-testid="calendar-panel-status"
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value)}
                        className="h-9 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
                      >
                        {statusOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
                    Assigned team member
                    <select
                      aria-label="Assigned team member"
                      data-testid="calendar-panel-assignee"
                      value={editAssignee}
                      onChange={(e) => setEditAssignee(e.target.value)}
                      className="h-9 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
                    >
                      <option value="">Unassigned</option>
                      {(detail?.assignable_members ?? []).map((m) => (
                        <option key={m.membership_id} value={m.membership_id}>
                          {m.full_name} ({enumLabel(m.role)})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
                    Note or reason (optional)
                    <input
                      type="text"
                      aria-label="Reason for change"
                      data-testid="calendar-panel-reason"
                      placeholder="e.g. Adjourned by court or reassigned"
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={updateMutation.isPending}
                      data-testid="calendar-panel-save"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                      {updateMutation.isPending ? "Saving..." : "Save changes"}
                    </button>
                  </div>
                  {saveMessage ? (
                    <div
                      className="text-xs text-[var(--color-ink-2)]"
                      data-testid="calendar-panel-save-message"
                    >
                      {saveMessage}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]">
                  This legal record is managed through its source workflow. Open the source record above to update it.
                </div>
              )}

              {/* Connected external calendars (always asks for confirmation before change) */}
              {detail?.external_syncs && detail.external_syncs.length > 0 ? (
                <div
                  className="space-y-2 rounded-lg border border-[var(--color-line-2)] p-3"
                  data-testid="calendar-panel-external-sync"
                >
                  <h3 className="font-semibold text-[var(--color-ink)]">
                    Connected external calendars
                  </h3>
                  <p className="text-xs text-[var(--color-mute)]">
                    CaseOps always asks for your confirmation before creating, editing, or cancelling an external calendar event.
                  </p>
                  <ul className="space-y-2">
                    {detail.external_syncs.map((sync) => {
                      const providerLabel =
                        sync.provider === "google_calendar" ? "Google Calendar" : "Outlook";
                      const isSynced = Boolean(sync.provider_event_id);
                      return (
                        <li
                          key={sync.connection_id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--color-line-2)] px-2.5 py-2"
                        >
                          <div>
                            <div className="font-medium text-[var(--color-ink)]">
                              {providerLabel}
                              {sync.display_email ? ` · ${sync.display_email}` : ""}
                            </div>
                            <div className="text-xs text-[var(--color-mute)]">
                              Status: {enumLabel(sync.sync_status, CALENDAR_SYNC_STATUS_LABELS)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={previewSyncMutation.isPending}
                              onClick={() =>
                                previewSyncMutation.mutate({
                                  provider: sync.provider,
                                  operation: "upsert",
                                })
                              }
                              data-testid={`calendar-panel-sync-${sync.provider}`}
                              className="inline-flex h-7 items-center rounded-md border border-[var(--color-line-2)] px-2.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
                            >
                              {isSynced ? "Update external" : "Sync event"}
                            </button>
                            {isSynced &&
                            sync.provider === "google_calendar" &&
                            activeEvent.kind === "hearing" ? (
                              <button
                                type="button"
                                disabled={previewSyncMutation.isPending}
                                onClick={() =>
                                  previewSyncMutation.mutate({
                                    provider: sync.provider,
                                    operation: "delete",
                                  })
                                }
                                data-testid={`calendar-panel-cancel-external-${sync.provider}`}
                                className="inline-flex h-7 items-center rounded-md border border-[var(--color-danger-200)] px-2 text-xs font-medium text-[var(--color-danger-700)] hover:bg-[var(--color-danger-50)]"
                              >
                                Cancel external
                              </button>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {/* Reminders */}
              {detail?.reminders && detail.reminders.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-[var(--color-ink)]">Scheduled reminders</h3>
                    <Link
                      href="/app/admin/notifications"
                      className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                    >
                      Reminder rules
                    </Link>
                  </div>
                  <ul className="space-y-1">
                    {detail.reminders.map((rem, idx) => (
                      <li
                        key={`${rem.channel}-${idx}`}
                        className="flex items-center justify-between rounded border border-[var(--color-line-2)] px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-medium text-[var(--color-ink)]">
                          {enumLabel(rem.channel, NOTIFICATION_CHANNEL_LABELS)}
                          {rem.offset_label ? ` · ${rem.offset_label}` : ""}
                        </span>
                        <span className="text-[var(--color-mute)]">
                          {rem.scheduled_for ? formatLegalDateTime(rem.scheduled_for) : enumLabel(rem.status, NOTIFICATION_STATUS_LABELS)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Audit / Change History */}
              <div className="space-y-2" data-testid="calendar-event-history">
                <h3 className="flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                  <History className="h-3.5 w-3.5" aria-hidden />
                  Event history
                </h3>
                {detailQuery.isPending ? (
                  <Skeleton className="h-12 w-full" />
                ) : detailQuery.isError ? (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-danger-200)] bg-[var(--color-danger-50)] px-3 py-2 text-xs text-[var(--color-danger-700)]">
                    <span>
                      {apiErrorMessage(detailQuery.error, "Could not load event history.")}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void detailQuery.refetch()}
                    >
                      Retry
                    </Button>
                  </div>
                ) : detail?.history && detail.history.length > 0 ? (
                  <ol className="space-y-2 border-l border-[var(--color-line-2)] pl-3">
                    {detail.history.map((entry) => (
                      <li key={entry.id} className="text-xs">
                        <div className="font-medium text-[var(--color-ink)]">
                          {entry.action_label}
                        </div>
                        <div className="text-[var(--color-ink-2)]">{entry.summary}</div>
                        <div className="mt-0.5 flex items-center gap-1 text-xs text-[var(--color-mute)]">
                          <Clock className="h-2.5 w-2.5" aria-hidden />
                          {formatLegalDateTime(entry.occurred_at)}
                          {entry.actor_name ? ` · ${entry.actor_name}` : ""}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-[var(--color-mute)]">
                    No recorded changes yet. Date updates, reassignments, postponements, completions, and cancellations appear here.
                  </p>
                )}
              </div>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {syncConfirm ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setSyncConfirm(null);
          }}
          title={
            syncConfirm.operation === "delete"
              ? `Cancel external ${syncConfirm.provider === "google_calendar" ? "Google Calendar" : "Outlook"} event?`
              : `Confirm ${syncConfirm.provider === "google_calendar" ? "Google Calendar" : "Outlook"} sync?`
          }
          description={syncConfirm.preview.summary}
          confirmLabel={
            syncConfirm.operation === "delete" ? "Cancel external event" : "Confirm external sync"
          }
          pendingLabel="Updating external calendar..."
          onConfirm={() => executeExternalSync(syncConfirm.provider, syncConfirm.operation)}
          errorFallback="Could not update the external calendar event."
          testId="calendar-panel-external-confirm-dialog"
        />
      ) : null}
    </>
  );
}
