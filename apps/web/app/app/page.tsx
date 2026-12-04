"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  BookOpenCheck,
  Briefcase,
  CalendarClock,
  CreditCard,
  FileSignature,
  Gavel,
  ListTodo,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  fetchMatterDashboardSummary,
  fetchTodayView,
  type TodayStreamKey,
  type TodayView,
} from "@/lib/api/endpoints";
import type { Matter } from "@/lib/api/schemas";
import { formatLegalDate } from "@/lib/dates";
import { useSession } from "@/lib/use-session";
import { codeLabel, FORUM_LEVEL_LABELS } from "@/lib/display-labels";

export default function DashboardPage() {
  const session = useSession();
  // The dashboard wants a single flat list for its stat cards; the
  // /app/matters page wants pagination. If both share ["matters",
  // "list"] react-query tries to reconcile a plain `MattersList` with
  // an `InfiniteData<MattersList>` when you navigate between them,
  // which throws ERR_ABORTED on the client-side transition. Keep the
  // dashboard on its own key.
  const dashboardQuery = useQuery({
    queryKey: ["matters", "dashboard-summary"],
    queryFn: () => fetchMatterDashboardSummary({ upcoming_limit: 50, recent_limit: 5 }),
    enabled: session.status === "authenticated",
  });
  // Home is the page a person lands on, so it leads with the work waiting
  // for them rather than counters about the system. It reads the same feed
  // as the Today page under the same query key, so opening Today afterwards
  // costs no second request, and each tile opens the page with the detail.
  const todayQuery = useQuery({
    queryKey: ["today", { horizon: 7 }],
    queryFn: () => fetchTodayView({ horizonDays: 7 }),
    enabled: session.status === "authenticated",
  });

  const summary = dashboardQuery.data;
  const upcoming = summary?.upcoming_hearings ?? [];
  const recent = summary?.recent_matters ?? [];
  const today = todayQuery.data;

  const userFirstName = session.context?.user.full_name.split(" ")[0] ?? "there";

  const hearingsThisWeek = summary?.hearings_next_7_days_count ?? 0;
  const tasks = streamCount(today, "tasks_due_or_overdue");
  const overdueTasks = (today?.tasks_due_or_overdue ?? []).filter((task) => task.overdue).length;
  const deadlines = streamCount(today, "deadlines_next_7d");
  const drafts = streamCount(today, "drafts_in_review");
  const ipActions = streamCount(today, "ip_coverage_actions");
  const invoices = streamCount(today, "overdue_invoices");
  // The feed's deadline stream also carries deadlines missed in the last two
  // weeks, so the tile says "due or overdue" and counts the overdue ones.
  const overdueDeadlines = (today?.deadlines_next_7d ?? []).filter((deadline) => deadline.days_until < 0).length;
  const fromToday = (stream: Stream, hint: string) => ({
    value: todayQuery.isSuccess ? stream.label : "—",
    hint: todayQuery.isPending ? "Loading" : todayQuery.isError ? "Could not load" : hint,
    href: "/app/today",
  });
  // A stream that stopped at its cap cannot say how many of its rows are
  // overdue, so it points at the page with the full list instead.
  const dueHint = (stream: Stream, overdue: number, none: string, noneOverdue: string) =>
    stream.count === 0
      ? none
      : stream.capped
        ? "Open Today for the full list"
        : overdue > 0
          ? `${overdue} overdue`
          : noneOverdue;
  const tiles: Tile[] = [
    {
      key: "hearings",
      icon: Gavel,
      label: "Hearings this week",
      value: dashboardQuery.isSuccess ? String(hearingsThisWeek) : "—",
      hint: dashboardQuery.isPending
        ? "Loading"
        : dashboardQuery.isError
          ? "Could not load"
          : hearingsThisWeek > 0
            ? "Across your open matters"
            : "Nothing scheduled in the next 7 days",
      href: "/app/hearings",
    },
    {
      key: "tasks",
      icon: ListTodo,
      label: "Tasks due or overdue",
      ...fromToday(tasks, dueHint(tasks, overdueTasks, "Nothing due", "None overdue")),
    },
    {
      key: "deadlines",
      icon: CalendarClock,
      label: "Deadlines due or overdue",
      ...fromToday(
        deadlines,
        dueHint(deadlines, overdueDeadlines, "None in the next 7 days", "Due in the next 7 days"),
      ),
    },
    {
      key: "drafts",
      icon: FileSignature,
      label: "Drafts to review",
      ...fromToday(drafts, drafts.count > 0 ? "Waiting for a reviewer" : "None waiting"),
    },
    // Shown only when there is something to act on, so a firm that does no
    // IP work or raises no invoices is not shown a permanent zero.
    ...(ipActions.count > 0
      ? [{
          key: "ip",
          icon: BookOpenCheck,
          label: "IP deadlines needing you",
          ...fromToday(ipActions, "To decide or acknowledge"),
        }]
      : []),
    ...(invoices.count > 0
      ? [{
          key: "invoices",
          icon: CreditCard,
          label: "Overdue invoices",
          ...fromToday(invoices, "Past their due date"),
        }]
      : []),
  ];
  const portfolioLine =
    summary && summary.total_visible_count > 0
      ? `${plural(summary.active_matters_count, "active matter")}, ${summary.intake_matters_count} in intake, ${summary.total_visible_count} in this workspace.`
      : "Your open matters and what is coming up.";

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Home"
        title={`Good to have you back, ${userFirstName}.`}
        description={portfolioLine}
        actions={
          <Button href="/app/matters">
            Open matters <ArrowUpRight className="h-4 w-4" />
          </Button>
        }
      />

      <section
        aria-label="Needs you"
        data-testid="home-needs-you"
        className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
      >
        {tiles.map(({ key, ...tile }) => (
          <StatCard key={key} testId={`home-tile-${key}`} {...tile} />
        ))}
      </section>

      {dashboardQuery.isError ? (
        <QueryErrorState
          title="Could not load your portfolio"
          error={dashboardQuery.error}
          onRetry={dashboardQuery.refetch}
        />
      ) : null}
      {todayQuery.isError ? (
        <QueryErrorState
          title="Could not load the work waiting for you"
          error={todayQuery.error}
          onRetry={todayQuery.refetch}
        />
      ) : null}

      <section className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Upcoming hearings</CardTitle>
              <CardDescription>
                Matters with a scheduled hearing, sorted by date.
              </CardDescription>
            </div>
            <Button href="/app/hearings" variant="outline" size="sm">
              Open hearings
            </Button>
          </CardHeader>
          <CardContent>
            {dashboardQuery.isPending ? (
              <div className="flex flex-col gap-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : upcoming.length === 0 ? (
              <EmptyState
                icon={Gavel}
                title="No upcoming hearings"
                description="Add a next-hearing date to a matter and it will show up here."
              />
            ) : (
              <ul className="divide-y divide-[var(--color-line-2)]">
                {upcoming.map((matter) => (
                  <li key={matter.id} className="py-3">
                    <MatterRow matter={matter} />
                  </li>
                ))}
              </ul>
            )}
            {!dashboardQuery.isPending &&
            summary &&
            summary.upcoming_hearings_total_count > upcoming.length ? (
              <div className="mt-3 text-xs text-[var(--color-mute)]">
                Showing {upcoming.length} of {summary.upcoming_hearings_total_count} upcoming
                hearings. Open Hearings for exact-date filtering.
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle as="h2">Recently opened</CardTitle>
            <CardDescription>Your last five matters.</CardDescription>
          </CardHeader>
          <CardContent>
            {dashboardQuery.isPending ? (
              <div className="flex flex-col gap-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            ) : recent.length === 0 ? (
              <EmptyState
                icon={Briefcase}
                title="No matters yet"
                description="Create your first matter to start tracking work."
                action={<Button href="/app/matters">Create a matter</Button>}
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {recent.map((matter) => (
                  <li key={matter.id}>
                    <Link
                      href={`/app/matters/${matter.id}`}
                      className="flex items-center justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-[var(--color-bg-2)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[var(--color-ink)]">
                          {matter.title}
                        </div>
                        <div className="truncate text-xs text-[var(--color-mute)]">
                          {matter.matter_code}
                        </div>
                      </div>
                      <StatusBadge status={matter.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

type Tile = {
  key: string;
  icon: LucideIcon;
  label: string;
  value: string;
  hint: string;
  href: string;
};

type Stream = { count: number; label: string; capped: boolean };

/** Rows the Today feed returned for one stream; "25+" when it stopped at its cap. */
function streamCount(view: TodayView | undefined, key: TodayStreamKey): Stream {
  const count = view?.[key]?.length ?? 0;
  const capped = Boolean(view?.stream_truncated?.[key]);
  return { count, label: capped ? `${count}+` : String(count), capped };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  href,
  testId,
}: Omit<Tile, "key"> & { testId: string }) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
    >
      <Card className="h-full transition-colors hover:bg-[var(--color-bg-2)]">
        <CardContent className="flex items-start gap-4 py-5">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-brand-50)] text-[var(--color-brand-700)]">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-mute-2)]">
              {label}
            </div>
            <div className="tabular text-2xl font-semibold tracking-tight text-[var(--color-ink)]">{value}</div>
            <div className="text-xs text-[var(--color-mute)]">{hint}</div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function MatterRow({ matter }: { matter: Matter }) {
  const hearingDate = formatLegalDate(matter.next_hearing_on, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return (
    <Link
      href={`/app/matters/${matter.id}`}
      className="flex items-center justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-[var(--color-bg-2)]"
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-[var(--color-ink)]">{matter.title}</div>
        <div className="truncate text-xs text-[var(--color-mute)]">
          {matter.court_name ?? (codeLabel(matter.forum_level, FORUM_LEVEL_LABELS) || matter.matter_code)}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="text-xs font-medium text-[var(--color-ink-2)]">{hearingDate}</span>
        <StatusBadge status={matter.status} />
      </div>
    </Link>
  );
}
