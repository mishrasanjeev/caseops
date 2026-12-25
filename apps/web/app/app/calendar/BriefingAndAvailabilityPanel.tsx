"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell, CalendarClock, Newspaper } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DateInput } from "@/components/ui/DateInput";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchCalendarAvailability,
  fetchCalendarDailyBriefing,
} from "@/lib/api/endpoints";
import type { CalendarEventRecord } from "@/lib/api/schemas";
import { cn } from "@/lib/cn";
import { formatLegalDate, hearingTimeLabel } from "@/lib/dates";

export function DailyBriefingDialog({
  open,
  onOpenChange,
  onSelectEvent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectEvent: (event: CalendarEventRecord) => void;
}) {
  const briefingQuery = useQuery({
    queryKey: ["calendar", "daily-briefing"],
    queryFn: () => fetchCalendarDailyBriefing(),
    enabled: open,
  });
  const data = briefingQuery.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="calendar-briefing-dialog">
        <DialogTitle className="flex items-center gap-2">
          <Newspaper className="h-5 w-5" aria-hidden />
          Daily calendar briefing
        </DialogTitle>
        <DialogDescription>
          {data
            ? `Summary for ${formatLegalDate(data.briefing_date)} (${data.timezone}).`
            : "Daily summary of hearings, deadlines, tasks, reminders, and review items."}
        </DialogDescription>

        {briefingQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : data ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-md border border-[var(--color-line-2)] p-2.5">
                <div className="text-xs text-[var(--color-mute)]">Today</div>
                <div className="mt-0.5 text-lg font-semibold text-[var(--color-ink)]">
                  {data.today_count}
                </div>
              </div>
              <div className="rounded-md border border-[var(--color-line-2)] p-2.5">
                <div className="text-xs text-[var(--color-mute)]">Overdue</div>
                <div className="mt-0.5 text-lg font-semibold text-[var(--color-danger-700)]">
                  {data.overdue_count}
                </div>
              </div>
              <div className="rounded-md border border-[var(--color-line-2)] p-2.5">
                <div className="text-xs text-[var(--color-mute)]">Next 7 days</div>
                <div className="mt-0.5 text-lg font-semibold text-[var(--color-ink)]">
                  {data.upcoming_7_days_count}
                </div>
              </div>
              <div className="rounded-md border border-[var(--color-line-2)] p-2.5">
                <div className="text-xs text-[var(--color-mute)]">Review required</div>
                <div className="mt-0.5 text-lg font-semibold text-[var(--color-warning-800)]">
                  {data.review_required_suggestions_count}
                </div>
              </div>
            </div>

            {data.highlights.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-[var(--color-ink-2)]">
                {data.highlights.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            ) : null}

            {data.today_events.length > 0 ? (
              <div>
                <h3 className="mb-1.5 font-semibold text-[var(--color-ink)]">
                  Scheduled today
                </h3>
                <ul className="space-y-1.5">
                  {data.today_events.map((ev) => (
                    <li key={ev.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenChange(false);
                          onSelectEvent(ev);
                        }}
                        className="flex w-full items-center justify-between rounded-md border border-[var(--color-line-2)] px-3 py-2 text-left hover:bg-[var(--color-line-1)]"
                      >
                        <span className="min-w-0 truncate font-medium text-[var(--color-ink)]">
                          {ev.matter_code} · {ev.title}
                        </span>
                        <span className="shrink-0 text-[var(--color-mute)]">
                          {hearingTimeLabel(ev) ?? formatLegalDate(ev.occurs_on)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] px-3 py-2">
              <div className="flex items-center gap-2 text-[var(--color-ink-2)]">
                <Bell className="h-3.5 w-3.5" aria-hidden />
                {data.active_reminder_rules_count} active reminder rules ·{" "}
                {data.queued_reminders_count} reminders queued
              </div>
              <Link
                href="/app/admin/notifications"
                className="font-medium text-[var(--color-brand-700)] hover:underline"
              >
                Configure reminders &amp; summaries
              </Link>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function AvailabilityDialog({
  open,
  onOpenChange,
  initialDate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialDate: string;
}) {
  const [targetDate, setTargetDate] = useState(initialDate);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [hoursMode, setHoursMode] = useState<"business" | "full">("business");

  const availabilityQuery = useQuery({
    queryKey: ["calendar", "availability", targetDate, durationMinutes, hoursMode],
    queryFn: () =>
      fetchCalendarAvailability({
        date: targetDate,
        durationMinutes,
        hoursMode,
      }),
    enabled: open && Boolean(targetDate),
  });
  const data = availabilityQuery.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="calendar-availability-dialog">
        <DialogTitle className="flex items-center gap-2">
          <CalendarClock className="h-5 w-5" aria-hidden />
          Check availability &amp; free slots
        </DialogTitle>
        <DialogDescription>
          Find open time windows on {formatLegalDate(targetDate)} before scheduling a hearing, conference, or client call.
        </DialogDescription>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
          <div className="flex flex-col gap-1">
            <label htmlFor="calendar-avail-date" className="text-xs font-medium text-[var(--color-mute)]">
              Date
            </label>
            <DateInput
              id="calendar-avail-date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </div>
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
            Slot duration
            <select
              aria-label="Slot duration"
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="h-9 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            >
              <option value={30}>30 minutes</option>
              <option value={60}>60 minutes</option>
              <option value={90}>90 minutes</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
            Working window
            <select
              aria-label="Availability hours mode"
              value={hoursMode}
              onChange={(e) => setHoursMode(e.target.value as "business" | "full")}
              className="h-9 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            >
              <option value="business">Business hours (09:00–19:00)</option>
              <option value="full">Full day (00:00–23:00)</option>
            </select>
          </label>
        </div>

        {availabilityQuery.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : data ? (
          <div className="space-y-3 text-xs">
            <p className="rounded-md bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]">
              {data.external_busy_note}
            </p>
            <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
              {data.suggested_free_slots.map((slot) => (
                <div
                  key={`${slot.start_time}-${slot.end_time}`}
                  data-testid={`calendar-avail-slot-${slot.start_time}`}
                  className={cn(
                    "rounded-md border px-2.5 py-1.5",
                    slot.status === "free"
                      ? "border-[var(--color-success-200)] bg-[var(--color-success-50)]/70 text-[var(--color-success-900)]"
                      : "border-[var(--color-line)] text-[var(--color-warning-700)]",
                  )}
                >
                  <div className="tabular-nums font-semibold">
                    {slot.start_time}–{slot.end_time}
                  </div>
                  <div className="truncate text-xs">
                    {slot.status === "free"
                      ? "Available"
                      : slot.busy_titles.join(", ") || "Busy"}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
