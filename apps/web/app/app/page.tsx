"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Briefcase,
  CalendarDays,
  Gavel,
  Sparkles,
  Upload,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";

import { WorkspaceActiveAlertsCard } from "@/components/matters/WorkspaceActiveAlertsCard";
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
import { cn } from "@/lib/cn";
import type { CompanySummary, Matter } from "@/lib/api/schemas";
import { formatLegalDate } from "@/lib/dates";
import { useCapability, useRole } from "@/lib/capabilities";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";
import { internalAppHref } from "@/lib/safe-href";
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
  // A workspace with no matter yet gets the three first steps instead of a
  // page of zeros and empty lists. "No matter this person can see" is not
  // that: walls, restrictions and team scoping hide matters from everyone but
  // the owner, so only the owner's count says the workspace itself is empty.
  // The count must also be fresh. A count of zero still being refreshed (the
  // first matter was created a moment ago) is not yet known to be zero.
  const role = useRole();
  const canManageUsers = useCapability("company:manage_users");
  const companyType = session.context?.company?.company_type;
  const seesNoMatters = dashboardQuery.isSuccess && (summary?.total_visible_count ?? 0) === 0;
  const checkingEmpty = dashboardQuery.isPending || (seesNoMatters && dashboardQuery.isFetching);
  const emptyWorkspace = seesNoMatters && !dashboardQuery.isFetching && role === "owner";
  const hasVisibleMatters = (summary?.total_visible_count ?? 0) > 0;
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
      label: "Tasks due or overdue",
      ...fromToday(tasks, dueHint(tasks, overdueTasks, "Nothing due", "None overdue")),
    },
    {
      key: "deadlines",
      label: "Deadlines due or overdue",
      ...fromToday(
        deadlines,
        dueHint(deadlines, overdueDeadlines, "None in the next 7 days", "Due in the next 7 days"),
      ),
    },
    {
      key: "drafts",
      label: "Drafts to review",
      ...fromToday(drafts, drafts.count > 0 ? "Waiting for a reviewer" : "None waiting"),
    },
    // Shown only when there is something to act on, so a firm that does no
    // IP work or raises no invoices is not shown a permanent zero.
    ...(ipActions.count > 0
      ? [{
          key: "ip",
          label: "IP deadlines needing you",
          ...fromToday(ipActions, "To decide or acknowledge"),
        }]
      : []),
    ...(invoices.count > 0
      ? [{
          key: "invoices",
          label: "Overdue invoices",
          ...fromToday(invoices, "Past their due date"),
        }]
      : []),
  ];
  const portfolioLine =
    summary && summary.total_visible_count > 0
      ? `${plural(summary.active_matters_count, "active matter")}, ${summary.intake_matters_count} in intake, ${summary.total_visible_count} in this workspace.`
      : "Your open matters and what is coming up.";
  // Work that does not hang off a matter (an IP deadline to acknowledge) still
  // shows for a workspace with no matters; a row of zeros does not.
  const somethingWaiting = tiles.some((tile) => tile.href === "/app/today" && /^[1-9]/.test(tile.value));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Home"
        title={`Good to have you back, ${userFirstName}.`}
        description={emptyWorkspace ? "Your workspace is ready. It has no matters yet." : portfolioLine}
        actions={
          emptyWorkspace || checkingEmpty ? undefined : (
            <Button href="/app/matters">
              Open matters <ArrowUpRight className="h-4 w-4" />
            </Button>
          )
        }
      />

      {/* Until the count is known the page shows neither the work tiles nor
          the first steps, so a new workspace never flashes one and then the
          other. */}
      {checkingEmpty ? (
        <div
          role="status"
          aria-label="Loading your workspace"
          data-testid="home-loading"
          className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
        >
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : null}
      {emptyWorkspace ? <FirstSteps companyType={companyType} /> : null}
      {checkingEmpty || (emptyWorkspace && !somethingWaiting) ? null : (
      // One ruled strip, a count to a cell. The 1px gaps show the strip's
      // own colour as the lines between cells, so they stay right however
      // the cells wrap; an odd last cell takes the full row on a phone.
      <section
        aria-label="Needs you"
        data-testid="home-needs-you"
        style={{ "--tiles": tiles.length } as CSSProperties}
        className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-[var(--color-line)] shadow-[var(--shadow-soft)] lg:grid-cols-[repeat(var(--tiles),minmax(0,1fr))]"
      >
        {tiles.map(({ key, ...tile }) => (
          <StatCard key={key} testId={`home-tile-${key}`} {...tile} />
        ))}
      </section>
      )}
      {!checkingEmpty && !emptyWorkspace && hasVisibleMatters ? (
        <nav
          aria-label="Quick actions"
          data-testid="home-quick-actions"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="mr-1 text-xs font-medium text-[var(--color-mute)]">
            Quick actions
          </span>
          <Button href="/app/assistant" variant="outline" size="sm">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            Ask Workspace
          </Button>
          <Button href="/app/imports" variant="outline" size="sm">
            <Upload className="h-3.5 w-3.5" aria-hidden />
            Import matters/docs
          </Button>
          {canManageUsers ? (
            <Button href="/app/admin/employees" variant="outline" size="sm">
              <UserPlus className="h-3.5 w-3.5" aria-hidden />
              Invite team
            </Button>
          ) : null}
          <Button href="/app/calendar" variant="outline" size="sm">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden />
            Connect calendar
          </Button>
        </nav>
      ) : null}
      {checkingEmpty || emptyWorkspace ? null : (
        <>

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

      {dashboardQuery.isError ? null : (
      <section className="grid gap-x-8 gap-y-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Upcoming hearings</CardTitle>
              <CardDescription>
                Matters with a scheduled hearing, sorted by date.
              </CardDescription>
            </div>
            <Button href="/app/hearings" variant="outline" size="sm" className="shrink-0 whitespace-nowrap">
              Open hearings
            </Button>
          </CardHeader>
          <CardContent className="py-1">
            {dashboardQuery.isPending ? (
              <div className="flex flex-col gap-3 py-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : upcoming.length === 0 ? (
              <EmptyState
                icon={Gavel}
                title="No upcoming hearings"
                description="Add a next-hearing date to a matter and it will show up here."
              />
            ) : (
              // A short plain table: it takes the section's width and its
              // cells wrap, so it never scrolls sideways; a phone drops the
              // court column and shows the court under the title.
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    <th scope="col" className={HEARING_HEAD}>Date</th>
                    <th scope="col" className={HEARING_HEAD}>Matter</th>
                    <th scope="col" className={cn(HEARING_HEAD, "hidden sm:table-cell")}>Court</th>
                    <th scope="col" className={HEARING_HEAD}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {upcoming.map((matter) => (
                    <MatterRow key={matter.id} matter={matter} />
                  ))}
                </tbody>
              </table>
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
          <CardContent className="py-1">
            {dashboardQuery.isPending ? (
              <div className="flex flex-col gap-3 py-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : recent.length === 0 ? (
              // Reached by a person who can see no matter in a workspace that
              // has some: the same words the Matters page uses for them.
              <EmptyState
                icon={Briefcase}
                title="No matters assigned to you yet"
                description="Ask an admin to add you to a matter."
              />
            ) : (
              <ul className="flex flex-col">
                {recent.map((matter) => {
                  const matterHref =
                    internalAppHref(`/app/matters/${encodeURIComponent(matter.id)}`) ?? "/app/matters";
                  return (
                    <li key={matter.id} className="border-b border-[var(--color-line-2)] last:border-0">
                      <Link
                        href={matterHref}
                        className="flex items-start justify-between gap-3 py-2 transition-colors hover:bg-[var(--color-bg-2)]"
                      >
                        <div className="min-w-0">
                          <div className="line-clamp-2 text-sm font-semibold text-[var(--color-ink)]">
                            {matter.title}
                          </div>
                          <div className="truncate font-mono text-xs text-[var(--color-mute)]">
                            {matter.matter_code}
                          </div>
                        </div>
                        <StatusBadge status={matter.status} className="mt-0.5" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
      )}
      {!dashboardQuery.isPending && !emptyWorkspace ? (
        <WorkspaceActiveAlertsCard enabled={session.status === "authenticated"} />
      ) : null}
        </>
      )}
    </div>
  );
}

type FirstStepItem = { readonly title: string; readonly detail: string };
type FirstStepsCopy = {
  readonly heading: string;
  readonly description: string;
  readonly steps: readonly [FirstStepItem, FirstStepItem, FirstStepItem];
};

const FIRST_STEPS_BY_COMPANY_TYPE: Record<CompanySummary["company_type"], FirstStepsCopy> = {
  law_firm: {
    heading: "Start with one matter",
    description:
      "Three steps put your first case on the calendar. The pages for hearings, tasks and drafts fill in from there.",
    steps: [
      {
        title: "Create your first matter",
        detail: "Its title, a code, the practice area and the court. Everything else can be added later.",
      },
      {
        title: "Add its next hearing date",
        detail: "On the matter's Hearings tab. The date then shows here, on Today, on the Calendar and in the Cause list.",
      },
      {
        title: "Upload its first document",
        detail: "On the matter's Documents tab. Orders, pleadings and notices can then be searched and used in drafts.",
      },
    ],
  },
  corporate_legal: {
    heading: "Start with your legal register",
    description:
      "Three steps set up your in-house matter register. Compliance deadlines, contract reviews and outside-counsel tracking flow from there.",
    steps: [
      {
        title: "Create your first matter",
        detail: "Record the contract or legal matter title, code, practice area and business unit. Stakeholders and outside counsel can be added anytime.",
      },
      {
        title: "Track compliance & notice deadlines",
        detail: "Add key filing, renewal or notice response dates so they appear here, on Today and on your team Calendar.",
      },
      {
        title: "Upload governing agreements",
        detail: "Attach contracts, notices or policies on the Documents tab so they can be searched, reviewed and cited in drafts.",
      },
    ],
  },
  solo: {
    heading: "Start your chamber register",
    description:
      "Three steps put your active brief on your daily diary. Hearings, drafting and matter billing organize around it.",
    steps: [
      {
        title: "Create your first matter",
        detail: "Enter the brief title, matter code, practice area and court. Client details and billing terms can follow later.",
      },
      {
        title: "Add your next hearing date",
        detail: "Record the upcoming listing on the Hearings tab so it tracks on Today, Calendar and your Cause list.",
      },
      {
        title: "Upload key pleadings or orders",
        detail: "Add the latest order or petition on the Documents tab to search authorities and draft directly from your file.",
      },
    ],
  },
};

/** What the owner of a new workspace sees until it has a matter: three steps and one button. */
function FirstSteps({ companyType }: { companyType?: CompanySummary["company_type"] }) {
  const copy =
    companyType && companyType in FIRST_STEPS_BY_COMPANY_TYPE
      ? FIRST_STEPS_BY_COMPANY_TYPE[companyType]
      : FIRST_STEPS_BY_COMPANY_TYPE.law_firm;
  return (
    <section aria-labelledby="home-first-steps-title" data-testid="home-first-steps">
      <Card>
        <CardHeader>
          <CardTitle as="h2" id="home-first-steps-title">
            {copy.heading}
          </CardTitle>
          <CardDescription>{copy.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-5">
            {copy.steps.map((step, index) => (
              <li key={step.title} className="flex items-start gap-4">
                <span
                  aria-hidden
                  className="w-6 shrink-0 font-mono text-xl font-medium text-[var(--color-ink)]"
                >
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-semibold text-[var(--color-ink)]">{step.title}</p>
                  <p className="max-w-2xl text-sm text-[var(--color-mute)]">{step.detail}</p>
                  {index === 0 ? (
                    <div className="mt-2">
                      <Button href={NEW_MATTER_LINK} className="min-h-11" data-testid="home-first-steps-create">
                        Create a matter
                      </Button>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </section>
  );
}

type Tile = {
  key: string;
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
  label,
  value,
  hint,
  href,
  testId,
}: Omit<Tile, "key"> & { testId: string }) {
  return (
    // The label comes first for a screen reader and for tests that read the
    // cell as text; the count is drawn ahead of it.
    <Link
      href={href}
      data-testid={testId}
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 bg-[var(--color-surface)] px-4 py-3.5 transition-colors last:odd:col-span-2 hover:bg-[var(--color-bg-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-brand-500)] lg:last:odd:col-span-1"
    >
      <span className="col-start-2 row-start-1 text-sm font-semibold text-[var(--color-ink)]">{label}</span>
      <span className="col-start-1 row-start-1 font-mono text-xl font-semibold tabular text-[var(--color-brand-700)]">{value}</span>
      <span className="col-start-2 row-start-2 text-xs text-[var(--color-mute)]">{hint}</span>
    </Link>
  );
}

const HEARING_HEAD =
  "border-b border-[var(--color-line)] px-2 py-1.5 text-left align-bottom text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--color-mute)] first:pl-0 last:pr-0";
const HEARING_CELL = "px-2 py-2 align-top text-[var(--color-ink-2)] first:pl-0 last:pr-0";

function MatterRow({ matter }: { matter: Matter }) {
  const hearingDate = formatLegalDate(matter.next_hearing_on);
  const court = matter.court_name ?? (codeLabel(matter.forum_level, FORUM_LEVEL_LABELS) || matter.matter_code);
  const matterHref =
    internalAppHref(`/app/matters/${encodeURIComponent(matter.id)}`) ?? "/app/matters";
  return (
    <tr className="border-b border-[var(--color-line-2)] last:border-0 hover:bg-[var(--color-bg-2)]">
      <td className={cn(HEARING_CELL, "whitespace-nowrap font-mono text-xs")}>{hearingDate}</td>
      <td className={HEARING_CELL}>
        <Link
          href={matterHref}
          className="font-semibold text-[var(--color-ink)] hover:underline"
        >
          {matter.title}
        </Link>
        {/* A phone has no room for the court column; the court sits under the title. */}
        <div className="text-xs text-[var(--color-mute)] sm:hidden">{court}</div>
      </td>
      <td className={cn(HEARING_CELL, "hidden sm:table-cell")}>{court}</td>
      <td className={HEARING_CELL}>
        <StatusBadge status={matter.status} />
      </td>
    </tr>
  );
}
