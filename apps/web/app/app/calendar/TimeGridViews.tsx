"use client";

import { Clock, ExternalLink } from "lucide-react";
import Link from "next/link";

import { Skeleton } from "@/components/ui/Skeleton";
import type { CalendarEventRecord } from "@/lib/api/schemas";
import { DISPLAY_META, WEEKDAY_LABELS, displayTypeForEvent, isoDate } from "@/lib/calendar/display";
import { cn } from "@/lib/cn";
import { hearingTimeLabel } from "@/lib/dates";

import { deepLinkForCalendarEvent } from "./AgendaView";

export type CalendarHoursMode = "business" | "full";

const BUSINESS_HOURS = Array.from({ length: 11 }, (_, i) => i + 9); // 09:00 .. 19:00
const FULL_DAY_HOURS = Array.from({ length: 24 }, (_, i) => i); // 00:00 .. 23:00

function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function eventHour(event: CalendarEventRecord): number | null {
  if (event.time_status !== "exact" || !event.hearing_time) return null;
  const match = /^(\d{2}):(\d{2})/.exec(event.hearing_time);
  if (!match) return null;
  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
}

export function HoursModeToggle({
  hoursMode,
  onChange,
}: {
  hoursMode: CalendarHoursMode;
  onChange: (mode: CalendarHoursMode) => void;
}) {
  return (
    <div
      className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs"
      data-testid="calendar-hours-toggle"
    >
      <span className="inline-flex items-center gap-1.5 text-[var(--color-mute)]">
        <Clock className="h-3.5 w-3.5" aria-hidden />
        Time slots
      </span>
      <div
        className="inline-flex items-center rounded-md border border-[var(--color-line-2)] bg-white p-0.5"
        role="group"
        aria-label="Time slot hours"
      >
        <button
          type="button"
          aria-pressed={hoursMode === "business"}
          onClick={() => onChange("business")}
          data-testid="calendar-hours-business"
          className={cn(
            "h-6 rounded-sm px-2.5 text-xs font-medium",
            hoursMode === "business"
              ? "bg-[var(--color-ink)] text-white"
              : "text-[var(--color-mute)] hover:text-[var(--color-ink)]",
          )}
        >
          Business hours (09:00–19:00)
        </button>
        <button
          type="button"
          aria-pressed={hoursMode === "full"}
          onClick={() => onChange("full")}
          data-testid="calendar-hours-full"
          className={cn(
            "h-6 rounded-sm px-2.5 text-xs font-medium",
            hoursMode === "full"
              ? "bg-[var(--color-ink)] text-white"
              : "text-[var(--color-mute)] hover:text-[var(--color-ink)]",
          )}
        >
          Full day (00:00–23:00)
        </button>
      </div>
    </div>
  );
}

export function CalendarEventChip({
  event,
  expanded = false,
  onSelectEvent,
}: {
  event: CalendarEventRecord;
  expanded?: boolean;
  onSelectEvent?: (event: CalendarEventRecord) => void;
}) {
  const meta = DISPLAY_META[displayTypeForEvent(event)];
  const hearingLabel = event.kind === "hearing" ? event.court_label : null;
  return (
    <Link
      href={deepLinkForCalendarEvent(event)}
      onClick={(e) => {
        if (
          onSelectEvent &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          !e.altKey &&
          e.button === 0
        ) {
          e.preventDefault();
          onSelectEvent(event);
        }
      }}
      className={cn(
        "group flex min-w-0 items-start gap-1 rounded-sm px-1 py-1 text-[11px] hover:bg-[var(--color-line-1)]",
        event.is_completed && "opacity-70",
      )}
      title={[
        meta.label,
        event.court_identity,
        event.matter_code,
        event.matter_title,
        event.title,
        hearingTimeLabel(event),
      ]
        .filter(Boolean)
        .join(" · ")}
      data-testid={`calendar-event-${event.id}`}
    >
      <span
        className={cn("mt-1 h-1.5 w-1.5 shrink-0 rounded-full", meta.dot)}
      />
      <span
        className={cn(
          "min-w-0 flex-1 text-[var(--color-ink)] group-hover:underline",
          expanded ? "break-words" : "truncate",
        )}
      >
        {hearingLabel ? (
          <span className="font-semibold">{hearingLabel}</span>
        ) : (
          <>
            <span className="font-semibold">{meta.shortLabel}:</span> {event.title}
          </>
        )}
        {expanded ? (
          <>
            <span className="block">
              {event.matter_code} · {event.matter_title}
            </span>
            {event.court_identity ? <span className="block">{event.court_identity}</span> : null}
            <span className="block">
              {event.occurs_on}
              {hearingTimeLabel(event) ? ` · ${hearingTimeLabel(event)}` : ""}
            </span>
            <span className="block">
              {event.title}
              {event.detail ? ` · ${event.detail}` : ""}
            </span>
          </>
        ) : null}
      </span>
      <ExternalLink
        className="h-3 w-3 shrink-0 text-[var(--color-mute)] opacity-0 group-hover:opacity-100"
        aria-hidden
      />
    </Link>
  );
}

export function WeekTimeGridView({
  weekStart,
  eventsByDay,
  isPending,
  todayKey,
  hoursMode,
  onHoursModeChange,
  onSelectEvent,
}: {
  weekStart: Date;
  eventsByDay: Map<string, CalendarEventRecord[]>;
  isPending: boolean;
  todayKey: string;
  hoursMode: CalendarHoursMode;
  onHoursModeChange: (mode: CalendarHoursMode) => void;
  onSelectEvent: (event: CalendarEventRecord) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    return d;
  });
  const hours = hoursMode === "full" ? FULL_DAY_HOURS : BUSINESS_HOURS;
  const visibleHourSet = new Set(hours);

  return (
    <div>
      <HoursModeToggle hoursMode={hoursMode} onChange={onHoursModeChange} />
      <div className="overflow-hidden rounded-lg border border-[var(--color-line-2)] bg-white">
        {/* Phones stack the days so every chip keeps a readable width. */}
        <div className="grid grid-cols-1 sm:grid-cols-7">
          {days.map((d, idx) => {
            const key = isoDate(d);
            const isToday = key === todayKey;
            const events = eventsByDay.get(key) ?? [];
            const allDayOrOutside: CalendarEventRecord[] = [];
            const byHour = new Map<number, CalendarEventRecord[]>();
            for (const event of events) {
              const hr = eventHour(event);
              if (hr !== null && visibleHourSet.has(hr)) {
                const list = byHour.get(hr) ?? [];
                list.push(event);
                byHour.set(hr, list);
              } else {
                allDayOrOutside.push(event);
              }
            }
            const anchorHours =
              hoursMode === "full" ? [0, 6, 9, 12, 15, 19, 23] : [9, 12, 15, 19];
            const visibleSlotHours = hours.filter(
              (hr) => (byHour.get(hr)?.length ?? 0) > 0 || anchorHours.includes(hr),
            );
            return (
              <div
                key={key}
                className={cn(
                  "flex min-w-0 flex-col border-[var(--color-line-2)] p-2 sm:min-h-[24rem]",
                  isToday && "bg-[var(--color-accent-bg)]",
                  idx < 6 && "border-b sm:border-b-0 sm:border-r",
                )}
                data-testid={`calendar-week-day-${key}`}
              >
                <div className="mb-2 flex items-baseline justify-between border-b border-[var(--color-line-2)] pb-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)]">
                    {WEEKDAY_LABELS[idx]}
                  </div>
                  <div
                    className={cn(
                      "text-sm font-semibold tabular",
                      isToday ? "text-[var(--color-accent)]" : "text-[var(--color-ink)]",
                    )}
                  >
                    {d.getDate()}
                  </div>
                </div>

                {isPending ? (
                  <Skeleton className="h-4 w-full" />
                ) : (
                  <div className="flex flex-col gap-2">
                    {events.length === 0 ? (
                      <div className="text-[10px] italic text-[var(--color-mute)]">No events</div>
                    ) : null}
                    {allDayOrOutside.length > 0 ? (
                      <div
                        className="rounded border border-[var(--color-line-2)]/70 bg-[var(--color-bg-2)]/50 p-1"
                        data-testid={`calendar-week-allday-${key}`}
                      >
                        <div className="px-1 text-[9px] font-semibold uppercase tracking-wide text-[var(--color-mute)]">
                          All day / session
                        </div>
                        <div className="mt-0.5 flex flex-col gap-1">
                          {allDayOrOutside.map((event) => (
                            <CalendarEventChip
                              key={event.id}
                              event={event}
                              onSelectEvent={onSelectEvent}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {visibleSlotHours.map((hr) => {
                      const slotEvents = byHour.get(hr) ?? [];
                      return (
                        <div
                          key={hr}
                          data-testid={`calendar-week-slot-${key}-${String(hr).padStart(2, "0")}`}
                          className="border-t border-dashed border-[var(--color-line-2)] pt-1"
                        >
                          <div className="font-mono text-[9px] text-[var(--color-mute)]">
                            {formatHourLabel(hr)}
                          </div>
                          {slotEvents.length > 0 ? (
                            <div className="mt-0.5 flex flex-col gap-1">
                              {slotEvents.map((event) => (
                                <CalendarEventChip
                                  key={event.id}
                                  event={event}
                                  onSelectEvent={onSelectEvent}
                                />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function DayEventCard({
  event,
  onSelectEvent,
}: {
  event: CalendarEventRecord;
  onSelectEvent: (event: CalendarEventRecord) => void;
}) {
  const meta = DISPLAY_META[displayTypeForEvent(event)];
  const Icon = meta.icon;
  return (
    <Link
      href={deepLinkForCalendarEvent(event)}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
          e.preventDefault();
          onSelectEvent(event);
        }
      }}
      className={cn(
        "group flex items-start gap-3 rounded-md border border-[var(--color-line-2)] bg-white px-3 py-2 hover:border-[var(--color-ink-3)]",
        event.is_completed && "opacity-75",
      )}
      data-testid={`calendar-event-${event.id}`}
    >
      <span
        className={cn(
          "mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white",
          meta.dot,
        )}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 break-words">
        <div className="font-medium text-[var(--color-ink)]">
          {event.kind === "hearing" && event.court_label ? <div>{event.court_label}</div> : null}
          {event.title}
        </div>
        <div className="text-xs text-[var(--color-mute)]">
          <span className="font-semibold text-[var(--color-ink-2)]">{meta.label}</span>
          {" · "}
          <span className="font-mono">{event.matter_code}</span>
          {" · "}
          {event.matter_title}
          {event.detail ? ` · ${event.detail}` : ""}
          {event.assignee_name ? ` · Assigned: ${event.assignee_name}` : ""}
          {event.court_identity ? <div>{event.court_identity}</div> : null}
          {hearingTimeLabel(event) ? <div>{hearingTimeLabel(event)}</div> : null}
        </div>
      </div>
      <ExternalLink
        className="h-4 w-4 shrink-0 text-[var(--color-mute)] opacity-0 group-hover:opacity-100"
        aria-hidden
      />
    </Link>
  );
}

export function DayTimeGridView({
  day,
  eventsByDay,
  isPending,
  todayKey,
  hoursMode,
  onHoursModeChange,
  onSelectEvent,
}: {
  day: Date;
  eventsByDay: Map<string, CalendarEventRecord[]>;
  isPending: boolean;
  todayKey: string;
  hoursMode: CalendarHoursMode;
  onHoursModeChange: (mode: CalendarHoursMode) => void;
  onSelectEvent: (event: CalendarEventRecord) => void;
}) {
  const key = isoDate(day);
  const isToday = key === todayKey;
  const events = eventsByDay.get(key) ?? [];
  const hours = hoursMode === "full" ? FULL_DAY_HOURS : BUSINESS_HOURS;
  const visibleHourSet = new Set(hours);

  const allDayOrOutside: CalendarEventRecord[] = [];
  const byHour = new Map<number, CalendarEventRecord[]>();
  for (const event of events) {
    const hr = eventHour(event);
    if (hr !== null && visibleHourSet.has(hr)) {
      const list = byHour.get(hr) ?? [];
      list.push(event);
      byHour.set(hr, list);
    } else {
      allDayOrOutside.push(event);
    }
  }

  return (
    <div>
      <HoursModeToggle hoursMode={hoursMode} onChange={onHoursModeChange} />
      <div
        className={cn(
          "rounded-lg border border-[var(--color-line-2)] bg-white p-4",
          isToday && "bg-[var(--color-accent-bg)]",
        )}
        data-testid={`calendar-day-pane-${key}`}
      >
        {isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-6 w-1/2" />
          </div>
        ) : (
          <div className="space-y-4">
            {events.length === 0 ? (
              <div className="text-sm italic text-[var(--color-mute)]">
                No hearings, tasks, or deadlines on this day.
              </div>
            ) : null}
            {allDayOrOutside.length > 0 ? (
              <div data-testid="calendar-day-allday">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-mute)]">
                  All day / session / untimed
                </div>
                <ul className="flex flex-col gap-2">
                  {allDayOrOutside.map((event) => (
                    <li key={event.id}>
                      <DayEventCard event={event} onSelectEvent={onSelectEvent} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="divide-y divide-[var(--color-line-2)] rounded-md border border-[var(--color-line-2)] bg-white">
              {hours.map((hr) => {
                const slotEvents = byHour.get(hr) ?? [];
                const hourStr = String(hr).padStart(2, "0");
                return (
                  <div
                    key={hr}
                    data-testid={`calendar-day-slot-${hourStr}`}
                    className="grid grid-cols-[4rem_minmax(0,1fr)] gap-3 px-3 py-2"
                  >
                    <div className="pt-1 font-mono text-xs text-[var(--color-mute)]">
                      {formatHourLabel(hr)}
                    </div>
                    <div className="min-w-0">
                      {slotEvents.length > 0 ? (
                        <ul className="flex flex-col gap-2">
                          {slotEvents.map((event) => (
                            <li key={event.id}>
                              <DayEventCard event={event} onSelectEvent={onSelectEvent} />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="h-5" aria-hidden />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
