"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, FileSearch, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { CappedList } from "@/components/ui/CappedList";
import { DateInput } from "@/components/ui/DateInput";
import { apiErrorMessage } from "@/lib/api/config";
import {
  extractCalendarDateSuggestions,
  reviewCalendarDateSuggestion,
} from "@/lib/api/endpoints";
import type {
  CalendarDateSuggestionRecord,
  CalendarDateSuggestionSource,
} from "@/lib/api/schemas";
import { cn } from "@/lib/cn";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { internalAppHref } from "@/lib/safe-href";

const SOURCE_TABS: Array<{ id: CalendarDateSuggestionSource | "all"; label: string }> = [
  { id: "all", label: "All sources" },
  { id: "order", label: "Orders" },
  { id: "notice", label: "Notices" },
  { id: "cause_list", label: "Cause lists" },
  { id: "email", label: "Emails" },
];

export function DateSuggestionsPanel({
  suggestions,
  reviewRequiredCount,
  isPending,
  canReview,
}: {
  suggestions: CalendarDateSuggestionRecord[];
  reviewRequiredCount: number;
  isPending: boolean;
  canReview: boolean;
}) {
  const queryClient = useQueryClient();
  const [activeSource, setActiveSource] = useState<CalendarDateSuggestionSource | "all">("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDate, setDraftDate] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const scanMutation = useMutation({
    mutationFn: () => extractCalendarDateSuggestions({ limit: 50 }),
    onSuccess: (res) => {
      setMessage(
        `Scanned ${res.examined_count} sources; ${res.review_required_count} legal dates require review.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["calendar", "date-suggestions"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar", "email-invitation-candidates"] });
    },
    onError: (err) => setMessage(apiErrorMessage(err, "Could not scan date suggestions.")),
  });

  const reviewMutation = useMutation({
    mutationFn: reviewCalendarDateSuggestion,
    onSuccess: (res) => {
      setEditingId(null);
      setMessage(
        res.suggestion.status === "confirmed"
          ? `Confirmed "${res.suggestion.suggested_title}" on ${formatLegalDate(res.suggestion.suggested_date)}.`
          : `Dismissed "${res.suggestion.suggested_title}".`,
      );
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
    },
    onError: (err) => setMessage(apiErrorMessage(err, "Could not update date suggestion.")),
  });

  const filtered =
    activeSource === "all"
      ? suggestions
      : suggestions.filter((item) => item.source_kind === activeSource);

  return (
    <section
      className="rounded-lg border border-[var(--color-line-2)] bg-white px-4 py-3"
      data-testid="calendar-date-suggestions-panel"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
            <Sparkles className="h-4 w-4 text-[var(--color-brand-700)]" aria-hidden />
            Legal date suggestions
            <span
              className="rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--color-warning-700)]"
              data-testid="calendar-date-suggestions-count"
            >
              {reviewRequiredCount} Review required
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--color-mute)]">
            Suggested dates from court orders, notices, cause lists, and emails stay marked Review required until an authorised user confirms them.
          </p>
        </div>

        {canReview ? (
          <button
            type="button"
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            data-testid="calendar-date-suggestions-scan"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
          >
            <FileSearch className="h-3.5 w-3.5" aria-hidden />
            {scanMutation.isPending ? "Scanning..." : "Scan legal sources"}
          </button>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter date suggestions by source">
        {SOURCE_TABS.map((tab) => {
          const active = activeSource === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveSource(tab.id)}
              data-testid={`calendar-suggestion-source-${tab.id}`}
              className={cn(
                "inline-flex h-7 items-center rounded-md border px-2.5 text-xs font-medium",
                active
                  ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-white"
                  : "border-[var(--color-line-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-line-1)]",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {message ? (
        <div
          className="mt-2 text-xs text-[var(--color-ink-2)]"
          data-testid="calendar-date-suggestions-message"
        >
          {message}
        </div>
      ) : null}

      {isPending ? (
        <div className="mt-3 text-xs text-[var(--color-mute)]">
          Checking legal date suggestions...
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-3 text-xs text-[var(--color-mute)]">
          No pending legal date suggestions in this source filter.
        </div>
      ) : (
        <CappedList
          items={filtered}
          cap={12}
          noun="suggestions"
          testId="calendar-date-suggestions-cap"
          className="mt-3"
        >
          {(visibleSuggestions) => (
            <ul className="divide-y divide-[var(--color-line-2)]">
              {visibleSuggestions.map((item) => {
                const isEditing = editingId === item.id;
                const safeSourceHref = internalAppHref(item.source_url);
                return (
                  <li
                    key={item.id}
                    data-testid={`calendar-date-suggestion-${item.id}`}
                    className="py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--color-ink)]">
                            {item.suggested_title}
                          </span>
                          <span className="rounded px-1.5 py-0.5 text-xs font-semibold text-[var(--color-warning-700)]">
                            Review required
                          </span>
                          <span className="rounded bg-[var(--color-line-1)] px-1.5 py-0.5 text-xs text-[var(--color-ink-2)]">
                            {codeLabel(item.source_kind)}
                          </span>
                        </div>
                        <div className="text-[var(--color-mute)]">
                          Suggested date:{" "}
                          <span className="font-medium text-[var(--color-ink)]">
                            {formatLegalDate(item.suggested_date)}
                          </span>
                          {" · "}
                          <span className="tabular-nums">{item.matter_code}</span> · {item.matter_title}
                          {" · "}
                          {item.source_label}
                          {item.source_page ? ` · Page ${item.source_page}` : ""}
                        </div>
                        {item.source_passage ? (
                          <p className="rounded bg-[var(--color-bg-2)] px-2.5 py-1.5 text-xs text-[var(--color-ink-2)]">
                            “{item.source_passage}”
                          </p>
                        ) : null}
                        {safeSourceHref ? (
                          <div className="flex flex-wrap items-center gap-3 pt-0.5">
                            <Link
                              href={internalAppHref(item.source_url) ?? "/app/calendar"}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                            >
                              Open source{item.source_page ? ` (Page ${item.source_page})` : ""}
                              <ExternalLink className="h-3 w-3" aria-hidden />
                            </Link>
                          </div>
                        ) : null}
                      </div>

                      {canReview && item.status === "review_required" ? (
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {!isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={reviewMutation.isPending}
                                onClick={() =>
                                  reviewMutation.mutate({
                                    suggestionId: item.id,
                                    action: "confirm",
                                  })
                                }
                                data-testid={`calendar-suggestion-confirm-${item.id}`}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--color-ink)] px-2.5 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                              >
                                <Check className="h-3 w-3" aria-hidden />
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(item.id);
                                  setDraftTitle(item.suggested_title);
                                  setDraftDate(item.suggested_date);
                                }}
                                className="inline-flex h-7 items-center rounded-md border border-[var(--color-line-2)] px-2 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={reviewMutation.isPending}
                                onClick={() =>
                                  reviewMutation.mutate({
                                    suggestionId: item.id,
                                    action: "reject",
                                  })
                                }
                                data-testid={`calendar-suggestion-reject-${item.id}`}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--color-line-2)] px-2 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] disabled:text-[var(--color-disabled-text)]"
                              >
                                <X className="h-3 w-3" aria-hidden />
                                Dismiss
                              </button>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {isEditing ? (
                      <div className="mt-2 grid grid-cols-1 gap-2 rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] p-2.5 sm:grid-cols-3">
                        <input
                          type="text"
                          aria-label="Edit suggested title"
                          value={draftTitle}
                          onChange={(e) => setDraftTitle(e.target.value)}
                          className="h-8 rounded-md border border-[var(--color-line-2)] bg-white px-2 text-xs text-[var(--color-ink)] sm:col-span-2"
                        />
                        <DateInput
                          value={draftDate}
                          onChange={(e) => setDraftDate(e.target.value)}
                        />
                        <div className="flex items-center gap-2 sm:col-span-3">
                          <button
                            type="button"
                            disabled={reviewMutation.isPending}
                            onClick={() =>
                              reviewMutation.mutate({
                                suggestionId: item.id,
                                action: "confirm",
                                title: draftTitle.trim() || item.suggested_title,
                                occurs_on: draftDate || item.suggested_date,
                              })
                            }
                            className="inline-flex h-7 items-center rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)]"
                          >
                            Save &amp; confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex h-7 items-center rounded-md border border-[var(--color-line-2)] px-2.5 text-xs text-[var(--color-mute)]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CappedList>
      )}
    </section>
  );
}
