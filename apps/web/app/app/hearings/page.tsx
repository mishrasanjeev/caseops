"use client";

import { type UseInfiniteQueryResult, type InfiniteData, useInfiniteQuery } from "@tanstack/react-query";
import { Calendar, CalendarCheck, Filter, Gavel } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { ScheduleViews } from "@/components/app/ScheduleViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  fetchMatterHearingFollowUp,
  fetchMatterHearingPortfolio,
} from "@/lib/api/endpoints";
import type { Matter, MatterHearingFollowUp } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, toLocalCalendarDate } from "@/lib/dates";
import { codeLabel, FORUM_LEVEL_LABELS } from "@/lib/display-labels";

// Past listing dates are not a bucket here: the "Past listing date" follow-up
// queue owns them (Aishwarya 2026-12-03 row 2). A second, client-computed past
// bucket used a different status rule and the browser's clock, so the page
// showed two "Past listing date" sections with the same matters.
type BucketKey = "this-week" | "next-7-30" | "later";

const BUCKET_TITLES: Record<BucketKey, string> = {
  "this-week": "This week",
  "next-7-30": "Next 30 days",
  later: "Later",
};

const BUCKET_ORDER: BucketKey[] = ["this-week", "next-7-30", "later"];

/** Rows per hearing portfolio page; Load more reads the next cursor page. */
const HEARINGS_PAGE = 50;

/** Rows per follow-up page; Load more reads the next page of one queue. */
const FOLLOW_UP_PAGE = 50;

type FollowUpQueue = "overdue" | "missing_date";
type FollowUpQuery = UseInfiniteQueryResult<InfiniteData<MatterHearingFollowUp, string | null>>;

function queueRows(page: MatterHearingFollowUp, queue: FollowUpQueue): Matter[] {
  return queue === "overdue" ? page.overdue_matters : page.missing_date_matters;
}

function queueCount(page: MatterHearingFollowUp, queue: FollowUpQueue): number | null {
  return queue === "overdue"
    ? (page.overdue_count ?? null)
    : (page.missing_date_count ?? null);
}

function useFollowUpQueue(queue: FollowUpQueue): FollowUpQuery {
  return useInfiniteQuery({
    queryKey: ["matters", "hearing-follow-up", queue],
    queryFn: ({ pageParam }) =>
      fetchMatterHearingFollowUp({
        queue,
        limit: FOLLOW_UP_PAGE,
        cursor: pageParam,
        include_total: pageParam == null,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}

/** The server's workspace calendar day, falling back to the browser's own day. */
function calendarToday(serverToday: string | null | undefined): Date {
  const fromServer = serverToday ? toLocalCalendarDate(serverToday) : null;
  if (fromServer) return fromServer;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

function bucketFor(hearingDate: string, today: Date): BucketKey | null {
  const date = toLocalCalendarDate(hearingDate);
  if (!date) return "later";
  const diff = Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  if (diff < 0) return null;
  if (diff <= 7) return "this-week";
  if (diff <= 30) return "next-7-30";
  return "later";
}

export default function AllHearingsPage() {
  const canSyncOutlook = useCapability("calendar:sync");
  const [exactDate, setExactDate] = useState("");
  // Below 1024 px the hearings come first and the date filter opens from a
  // button; at 1024 px and wider it is always shown, whatever this says.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hearingsQuery = useInfiniteQuery({
    queryKey: ["matters", "hearing-portfolio", exactDate || "all"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      fetchMatterHearingPortfolio({
        date: exactDate || undefined,
        // Past listing dates come from the follow-up queue below.
        upcoming: exactDate ? undefined : true,
        limit: HEARINGS_PAGE,
        cursor: pageParam,
        include_total: pageParam == null,
      }),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const overdueQuery = useFollowUpQueue("overdue");
  const missingQuery = useFollowUpQueue("missing_date");
  const overdueTotal = overdueQuery.data?.pages[0]?.overdue_count ?? 0;
  const missingTotal = missingQuery.data?.pages[0]?.missing_date_count ?? 0;
  const showFollowUp =
    overdueQuery.isError || missingQuery.isError || overdueTotal > 0 || missingTotal > 0;

  const hearingPages = hearingsQuery.data?.pages ?? [];
  const firstHearingPage = hearingPages[0];
  const latestHearingPage = hearingPages[hearingPages.length - 1];
  const seenHearings = new Set<string>();
  const withHearings = hearingPages
    .flatMap((page) => page.matters)
    .filter((m) => {
      if (!m.next_hearing_on || seenHearings.has(m.id)) return false;
      seenHearings.add(m.id);
      return true;
    })
    .sort((a, b) =>
      (a.next_hearing_on ?? "").localeCompare(b.next_hearing_on ?? ""),
    );

  const today = calendarToday(firstHearingPage?.today);
  const totalHearingsCount = firstHearingPage?.total_count ?? withHearings.length;
  const hearingsTruncated = Boolean(latestHearingPage?.truncated || hearingsQuery.hasNextPage);
  const shownHearingsCount =
    withHearings.length > 0 ? withHearings.length : (latestHearingPage?.limit ?? HEARINGS_PAGE);
  const buckets: Record<BucketKey, Matter[]> = {
    "this-week": [],
    "next-7-30": [],
    later: [],
  };
  for (const matter of withHearings) {
    const bucket = bucketFor(matter.next_hearing_on!, today);
    if (bucket) buckets[bucket].push(matter);
  }
  const upcomingCount = BUCKET_ORDER.reduce((sum, key) => sum + buckets[key].length, 0);

  return (
    <div className="flex flex-col gap-6">
      <ScheduleViews current="hearings" />
      <PageHeader
        eyebrow="Hearings"
        title="Hearings across your portfolio"
        description="Every open matter with a scheduled hearing, bucketed by urgency. Open a matter to run court-sync or generate a hearing pack."
      />

      <div className="lg:hidden">
        <Button
          type="button"
          variant="outline"
          aria-expanded={filtersOpen}
          aria-controls="hearing-filters"
          onClick={() => setFiltersOpen((open) => !open)}
          data-testid="hearing-filters-toggle"
        >
          <Filter className="h-4 w-4" aria-hidden />
          {exactDate ? "Filters (1)" : "Filters"}
        </Button>
      </div>
      <Card id="hearing-filters" className={filtersOpen ? undefined : "max-lg:hidden"}>
        <CardHeader>
          <CardTitle as="h2" className="text-base">
            Date filter
          </CardTitle>
          <CardDescription>
            Choose one date to see only matters scheduled for that hearing date.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label="Exact hearing date">
            <Input
              type="date"
              value={exactDate}
              onChange={(event) => setExactDate(event.target.value)}
            />
          </Field>
          {exactDate ? (
            <Button type="button" variant="outline" onClick={() => setExactDate("")}>
              Clear date
            </Button>
          ) : null}
        </CardContent>
      </Card>
      {/* Outside the card above: on a narrow screen that card is closed until
          Filters is pressed, and a list cut off at its limit must still say so. */}
      {firstHearingPage ? (
        <p className="text-sm text-[var(--color-mute)]" data-testid="hearings-count">
          {totalHearingsCount} {exactDate ? "matching" : "upcoming"} hearing
          {totalHearingsCount === 1 ? "" : "s"}
          {hearingsTruncated ? `; showing first ${shownHearingsCount}` : ""}
        </p>
      ) : null}

      {!exactDate && showFollowUp ? (
        <section className="grid gap-4 lg:grid-cols-2" aria-label="Hearing date follow-up">
          <FollowUpCard
            title="Past listing date"
            description="Open matters whose listing date has passed. Record the outcome or the next date."
            queue="overdue"
            query={overdueQuery}
            loadMoreLabel="Load more past-listing matters"
            canSyncOutlook={canSyncOutlook}
          />
          <FollowUpCard
            title="Missing hearing date"
            description="Active matters with no next-hearing date recorded."
            queue="missing_date"
            query={missingQuery}
            loadMoreLabel="Load more matters missing a date"
            canSyncOutlook={canSyncOutlook}
          />
        </section>
      ) : null}

      {hearingsQuery.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : hearingsQuery.isError ? (
        <QueryErrorState
          title="Could not load hearings"
          error={hearingsQuery.error}
          onRetry={hearingsQuery.refetch}
        />
      ) : (exactDate ? withHearings.length : upcomingCount) === 0 ? (
        <EmptyState
          icon={Gavel}
          title={exactDate ? "No hearings on this date" : "No upcoming hearings"}
          description={
            exactDate
              ? "Choose another date or clear the filter to see the full hearing portfolio."
              : "A matter's next hearing appears here once its date is recorded on the matter."
          }
          action={
            exactDate ? undefined : (
              <Button href="/app/matters" variant="outline" size="sm" data-testid="hearings-empty-open-matters">
                Open Matters
              </Button>
            )
          }
        />
      ) : exactDate ? (
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle as="h2" className="text-base">
                {formatLegalDate(exactDate)} ({withHearings.length})
              </CardTitle>
              <CardDescription>
                Matters whose stored next-hearing date exactly matches the selected date.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-[var(--color-line-2)]">
                {withHearings.map((matter) => (
                  <li key={matter.id} className="py-3">
                    <HearingRow matter={matter} canSyncOutlook={canSyncOutlook} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          {hearingsQuery.hasNextPage ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void hearingsQuery.fetchNextPage()}
                disabled={hearingsQuery.isFetchingNextPage}
                data-testid="hearings-load-more"
              >
                {hearingsQuery.isFetchingNextPage ? "Loading..." : "Load more hearings"}
              </Button>
            </div>
          ) : null}
          {hearingsQuery.isFetchNextPageError ? (
            <p role="alert" className="text-sm text-[var(--color-danger-700)]">
              Could not load more hearings. Try Load more again.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {BUCKET_ORDER.map((key) => {
            const list = buckets[key];
            if (list.length === 0) return null;
            return (
              <Card key={key}>
                <CardHeader>
                  <CardTitle as="h2" className="text-base">
                    {BUCKET_TITLES[key]} ({list.length})
                  </CardTitle>
                  <CardDescription>
                    {key === "this-week"
                      ? "Hearings today and in the next 7 days."
                      : key === "next-7-30"
                        ? "Hearings between 8 and 30 days out."
                        : "Further out — keep an eye on filing deadlines."}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="divide-y divide-[var(--color-line-2)]">
                    {list.map((matter) => (
                      <li key={matter.id} className="py-3">
                        <HearingRow matter={matter} canSyncOutlook={canSyncOutlook} />
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            );
          })}
          {hearingsQuery.hasNextPage ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void hearingsQuery.fetchNextPage()}
                disabled={hearingsQuery.isFetchingNextPage}
                data-testid="hearings-load-more"
              >
                {hearingsQuery.isFetchingNextPage ? "Loading..." : "Load more hearings"}
              </Button>
            </div>
          ) : null}
          {hearingsQuery.isFetchNextPageError ? (
            <p role="alert" className="text-sm text-[var(--color-danger-700)]">
              Could not load more hearings. Try Load more again.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function FollowUpCard({
  title,
  description,
  queue,
  query,
  loadMoreLabel,
  canSyncOutlook,
}: {
  title: string;
  description: string;
  queue: FollowUpQueue;
  query: FollowUpQuery;
  loadMoreLabel: string;
  canSyncOutlook: boolean;
}) {
  const pages = query.data?.pages ?? [];
  const total = pages.length ? queueCount(pages[0], queue) : null;
  const seen = new Set<string>();
  const matters = pages
    .flatMap((page) => queueRows(page, queue))
    .filter((matter) => (seen.has(matter.id) ? false : (seen.add(matter.id), true)));
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="text-base">
          {total === null ? title : `${title} (${total})`}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : query.isError && matters.length === 0 ? (
          <QueryErrorState
            title={`Could not load the ${title.toLowerCase()} queue`}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : matters.length === 0 ? (
          <div className="text-sm text-[var(--color-mute)]">No matters in this follow-up queue.</div>
        ) : (
          <ul className="divide-y divide-[var(--color-line-2)]">
            {matters.map((matter) => (
              <li key={matter.id} className="py-3">
                <HearingRow matter={matter} canSyncOutlook={canSyncOutlook} />
              </li>
            ))}
          </ul>
        )}
        {matters.length > 0 && ((total !== null && matters.length < total) || query.hasNextPage) ? (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {total !== null ? (
              <p role="status" className="text-sm text-[var(--color-mute)]">
                Showing {matters.length} of {total}.
              </p>
            ) : null}
            {query.hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
              >
                {query.isFetchingNextPage ? "Loading..." : loadMoreLabel}
              </Button>
            ) : null}
          </div>
        ) : null}
        {query.isFetchNextPageError ? (
          <p role="alert" className="mt-2 text-sm text-[var(--color-danger-700)]">
            Could not load more matters. Try Load more again.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium text-[var(--color-ink-2)]">
      {label}
      {children}
    </label>
  );
}

function HearingRow({
  matter,
  canSyncOutlook,
}: {
  matter: Matter;
  canSyncOutlook: boolean;
}) {
  const date = formatLegalDate(matter.next_hearing_on, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return (
    <Link
      href={`/app/matters/${matter.id}/hearings`}
      className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-[var(--color-bg-2)]"
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-[var(--color-ink)]">
          {matter.title}
        </div>
        <div className="truncate text-xs text-[var(--color-mute)]">
          {matter.court_name ?? (codeLabel(matter.forum_level, FORUM_LEVEL_LABELS) || matter.matter_code)}
          {matter.judge_name ? ` · ${matter.judge_name}` : ""}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <div className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-ink-2)]">
          <Calendar className="h-3 w-3" aria-hidden /> {date}
        </div>
        {canSyncOutlook ? (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-mute)]"
            data-testid="hearings-sync-affordance"
          >
            <CalendarCheck className="h-3 w-3" aria-hidden /> Sync in matter
          </span>
        ) : null}
        <StatusBadge status={matter.status} />
      </div>
    </Link>
  );
}
