"use client";

import { CalendarClock, Filter, Newspaper, X } from "lucide-react";
import { useState } from "react";

import type { CalendarEventDisplayType, CalendarQuickView } from "@/lib/api/schemas";
import { DISPLAY_META, DISPLAY_ORDER } from "@/lib/calendar/display";
import { cn } from "@/lib/cn";

export type CalendarFilterState = {
  quickView: CalendarQuickView | null;
  displayType: CalendarEventDisplayType | "";
  matterOrClient: string;
  court: string;
  assigneeId: string;
  status: string;
  priority: string;
};

export const EMPTY_CALENDAR_FILTERS: CalendarFilterState = {
  quickView: null,
  displayType: "",
  matterOrClient: "",
  court: "",
  assigneeId: "",
  status: "",
  priority: "",
};

const QUICK_VIEWS: Array<{ id: CalendarQuickView; label: string }> = [
  { id: "today", label: "Today" },
  { id: "upcoming_7", label: "Upcoming 7 days" },
  { id: "upcoming_30", label: "Upcoming 30 days" },
  { id: "overdue", label: "Overdue" },
  { id: "completed", label: "Completed" },
];

export function countActiveCalendarFilters(filters: CalendarFilterState): number {
  let count = 0;
  if (filters.displayType) count += 1;
  if (filters.matterOrClient.trim()) count += 1;
  if (filters.court.trim()) count += 1;
  if (filters.assigneeId) count += 1;
  if (filters.status) count += 1;
  if (filters.priority) count += 1;
  return count;
}

export function CalendarFilterBar({
  filters,
  onChange,
  onSelectQuickView,
  onReset,
  assigneeOptions,
  courtOptions,
  onOpenBriefing,
  onOpenAvailability,
}: {
  filters: CalendarFilterState;
  onChange: (patch: Partial<CalendarFilterState>) => void;
  onSelectQuickView: (quickView: CalendarQuickView | null) => void;
  onReset: () => void;
  assigneeOptions: Array<{ id: string; label: string }>;
  courtOptions: string[];
  onOpenBriefing?: () => void;
  onOpenAvailability?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const activeCount = countActiveCalendarFilters(filters);
  const hasAny = activeCount > 0 || filters.quickView !== null;

  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-[var(--color-line-2)] bg-white px-3 py-2"
      data-testid="calendar-controls-bar"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Quick views"
          data-testid="calendar-quick-views"
        >
          {QUICK_VIEWS.map((item) => {
            const active = filters.quickView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectQuickView(active ? null : item.id)}
                data-testid={`calendar-quick-${item.id}`}
                className={cn(
                  "inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-medium transition-colors",
                  active
                    ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-white"
                    : "border-[var(--color-line-2)] bg-white text-[var(--color-ink-2)] hover:bg-[var(--color-line-1)]",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onOpenBriefing ? (
            <button
              type="button"
              onClick={onOpenBriefing}
              data-testid="calendar-briefing-open"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-2.5 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-line-1)]"
            >
              <Newspaper className="h-3.5 w-3.5" aria-hidden />
              Daily briefing
            </button>
          ) : null}
          {onOpenAvailability ? (
            <button
              type="button"
              onClick={onOpenAvailability}
              data-testid="calendar-availability-open"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-2.5 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-line-1)]"
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden />
              Availability
            </button>
          ) : null}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            data-testid="calendar-filters-toggle"
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium",
              expanded || activeCount > 0
                ? "border-[var(--color-ink)] bg-[var(--color-line-1)] text-[var(--color-ink)]"
                : "border-[var(--color-line-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-line-1)]",
            )}
          >
            <Filter className="h-3.5 w-3.5" aria-hidden />
            Filters{activeCount > 0 ? ` (${activeCount})` : ""}
          </button>
          {hasAny ? (
            <button
              type="button"
              onClick={onReset}
              data-testid="calendar-filters-clear"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--color-line-2)] px-2 text-xs text-[var(--color-mute)] hover:text-[var(--color-ink)]"
            >
              <X className="h-3 w-3" aria-hidden />
              Clear
            </button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <div
          className="grid grid-cols-1 gap-2 border-t border-[var(--color-line-2)] pt-2 sm:grid-cols-2 lg:grid-cols-6"
          data-testid="calendar-filters-panel"
        >
          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-mute)]">
            Event type
            <select
              aria-label="Filter by event type"
              data-testid="calendar-filter-type"
              value={filters.displayType}
              onChange={(e) =>
                onChange({ displayType: e.target.value as CalendarEventDisplayType | "" })
              }
              className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            >
              <option value="">All event types</option>
              {DISPLAY_ORDER.map((type) => (
                <option key={type} value={type}>
                  {DISPLAY_META[type].label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-mute)]">
            Matter or client
            <input
              type="text"
              aria-label="Filter by matter or client"
              data-testid="calendar-filter-matter"
              placeholder="Code, title, or client"
              value={filters.matterOrClient}
              onChange={(e) => onChange({ matterOrClient: e.target.value })}
              className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            />
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-mute)]">
            Court or forum
            <input
              type="text"
              list="calendar-court-suggestions"
              aria-label="Filter by court"
              data-testid="calendar-filter-court"
              placeholder="e.g. Delhi High Court"
              value={filters.court}
              onChange={(e) => onChange({ court: e.target.value })}
              className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            />
            <datalist id="calendar-court-suggestions">
              {courtOptions.map((court) => (
                <option key={court} value={court} />
              ))}
            </datalist>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-mute)]">
            Assigned person
            <select
              aria-label="Filter by assigned person"
              data-testid="calendar-filter-assignee"
              value={filters.assigneeId}
              onChange={(e) => onChange({ assigneeId: e.target.value })}
              className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            >
              <option value="">Anyone</option>
              <option value="__unassigned__">Unassigned</option>
              {assigneeOptions.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-mute)]">
            Status
            <select
              aria-label="Filter by status"
              data-testid="calendar-filter-status"
              value={filters.status}
              onChange={(e) => onChange({ status: e.target.value })}
              className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            >
              <option value="">Open items</option>
              <option value="all">All statuses</option>
              <option value="scheduled">Scheduled</option>
              <option value="adjourned">Adjourned</option>
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="overdue">Overdue</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--color-mute)]">
            Priority
            <select
              aria-label="Filter by priority"
              data-testid="calendar-filter-priority"
              value={filters.priority}
              onChange={(e) => onChange({ priority: e.target.value })}
              className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)]"
            >
              <option value="">All priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
      ) : null}
    </div>
  );
}
