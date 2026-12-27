"use client";

import { Clock, ExternalLink, MapPin, User } from "lucide-react";
import Link from "next/link";

import { Skeleton } from "@/components/ui/Skeleton";
import type { CalendarEventRecord } from "@/lib/api/schemas";
import { DISPLAY_META, MONTH_NAMES, WEEKDAY_LABELS, displayTypeForEvent, parseIsoDate } from "@/lib/calendar/display";
import { cn } from "@/lib/cn";
import { formatLegalDate, hearingTimeLabel } from "@/lib/dates";
import { enumLabel, PRIORITY_LABELS, TASK_STATUS_LABELS } from "@/lib/display-labels";

export function deepLinkForCalendarEvent(event: CalendarEventRecord): string {
  switch (event.kind) {
    case "hearing":
      if (event.ip_docket_id && event.matter_id.startsWith("ip-docket:")) {
        return `/app/ip?docket=${encodeURIComponent(event.ip_docket_id)}`;
      }
      return `/app/matters/${event.matter_id}/hearings`;
    case "task":
      if (event.ip_docket_id && event.matter_id.startsWith("ip-docket:")) {
        return `/app/ip?docket=${encodeURIComponent(event.ip_docket_id)}`;
      }
      return `/app/matters/${event.matter_id}/tasks`;
    case "deadline":
      if (event.ip_docket_id) {
        return `/app/ip?docket=${encodeURIComponent(event.ip_docket_id)}`;
      }
      if (event.matter_id.startsWith("notice:")) {
        return "/app/notices";
      }
      return `/app/matters/${event.matter_id}/tasks`;
  }
}

export function AgendaView({
  events,
  isPending,
  todayKey,
  onSelectEvent,
}: {
  events: CalendarEventRecord[];
  isPending: boolean;
  todayKey: string;
  onSelectEvent: (event: CalendarEventRecord) => void;
}) {
  if (isPending) {
    return (
      <div
        className="flex flex-col gap-3 rounded-lg border border-[var(--color-line-2)] bg-white p-4"
        data-testid="calendar-agenda-view"
      >
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }

  const grouped = new Map<string, CalendarEventRecord[]>();
  for (const event of events) {
    const list = grouped.get(event.occurs_on) ?? [];
    list.push(event);
    grouped.set(event.occurs_on, list);
  }
  const dates = Array.from(grouped.keys()).sort();

  return (
    <div
      className="overflow-hidden rounded-lg border border-[var(--color-line-2)] bg-white"
      data-testid="calendar-agenda-view"
    >
      {dates.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-[var(--color-mute)]">
          No matching calendar events in this date window.
        </div>
      ) : (
        <div className="divide-y divide-[var(--color-line-2)]">
          {dates.map((iso) => {
            const items = grouped.get(iso) ?? [];
            const parsed = parseIsoDate(iso);
            const isToday = iso === todayKey;
            const isPast = iso < todayKey;
            const weekday = parsed ? WEEKDAY_LABELS[(parsed.getDay() + 6) % 7] : "";
            const monthShort = parsed ? MONTH_NAMES[parsed.getMonth()].slice(0, 3) : "";
            return (
              <section
                key={iso}
                data-testid={`calendar-agenda-day-${iso}`}
                className={cn("p-3 sm:p-4", isToday && "bg-[var(--color-brand-50)]/50")}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                      {weekday ? `${weekday}, ` : ""}
                      {formatLegalDate(iso)}
                      {parsed ? ` (${parsed.getDate()} ${monthShort})` : ""}
                    </h2>
                    {isToday ? (
                      <span className="rounded-full bg-[var(--color-brand-700)] px-2 py-0.5 text-xs font-semibold text-white">
                        Today
                      </span>
                    ) : null}
                    {isPast && items.some((i) => i.is_overdue) ? (
                      <span className="rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--color-danger-700)]">
                        Overdue
                      </span>
                    ) : null}
                  </div>
                  <span className="text-xs text-[var(--color-mute)]">
                    {items.length} {items.length === 1 ? "item" : "items"}
                  </span>
                </div>
                <ul className="flex flex-col gap-2">
                  {items.map((event) => {
                    const meta = DISPLAY_META[displayTypeForEvent(event)];
                    const Icon = meta.icon;
                    const timeText = hearingTimeLabel(event);
                    return (
                      <li key={event.id}>
                        <Link
                          href={deepLinkForCalendarEvent(event)}
                          onClick={(e) => {
                            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                              e.preventDefault();
                              onSelectEvent(event);
                            }
                          }}
                          data-testid={`calendar-event-${event.id}`}
                          className="group flex flex-wrap items-start justify-between gap-3 rounded-md border border-[var(--color-line-2)] bg-white px-3 py-2.5 text-left transition-colors hover:border-[var(--color-ink-3)]"
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <span
                              className={cn(
                                "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white",
                                meta.dot,
                              )}
                            >
                              <Icon className="h-3.5 w-3.5" aria-hidden />
                            </span>
                            <div className="min-w-0 flex-1 break-words">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-[var(--color-ink)] group-hover:underline">
                                  {event.title}
                                </span>
                                <span className="rounded bg-[var(--color-line-1)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-ink-2)]">
                                  {meta.label}
                                </span>
                                {event.status ? (
                                  <span
                                    className={cn(
                                      "rounded px-1.5 py-0.5 text-xs font-medium",
                                      event.is_completed
                                        ? "bg-[var(--color-success-50)] text-[var(--color-success-800)]"
                                        : event.is_overdue
                                          ? "text-[var(--color-danger-700)]"
                                          : "bg-[var(--color-line-1)] text-[var(--color-mute)]",
                                    )}
                                  >
                                    {enumLabel(event.status, TASK_STATUS_LABELS)}
                                  </span>
                                ) : null}
                                {event.priority ? (
                                  <span className="rounded border border-[var(--color-line-2)] px-1.5 py-0.5 text-xs text-[var(--color-mute)]">
                                    {enumLabel(event.priority, PRIORITY_LABELS)}
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-mute)]">
                                <span>
                                  <span className="tabular-nums text-[var(--color-ink-2)]">
                                    {event.matter_code}
                                  </span>
                                  {" · "}
                                  {event.matter_title}
                                </span>
                                {event.client_name ? <span>Client: {event.client_name}</span> : null}
                                {event.court_label ? (
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="h-3 w-3" aria-hidden />
                                    {event.court_label}
                                  </span>
                                ) : null}
                                {timeText ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="h-3 w-3" aria-hidden />
                                    {timeText}
                                  </span>
                                ) : null}
                                {event.assignee_name ? (
                                  <span className="inline-flex items-center gap-1">
                                    <User className="h-3 w-3" aria-hidden />
                                    {event.assignee_name}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                          <ExternalLink
                            className="mt-1 h-4 w-4 shrink-0 text-[var(--color-mute)] opacity-0 group-hover:opacity-100"
                            aria-hidden
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
