"use client";

// Simplification R10: unified Today landing cockpit rendered by both `/app`
// and `/app/today` with no client redirect. Counts sit in one jump strip at
// the top, prioritised work streams + active alerts lead in the main column,
// and Recently opened matters + a dismissible Finish setup checklist sit at
// the side.

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  CheckSquare,
  ClipboardCheck,
  Gavel,
  Receipt,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";

import { WorkspaceActiveAlertsCard } from "@/components/matters/WorkspaceActiveAlertsCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StatusMarker } from "@/components/ui/StatusMarker";
import {
  fetchMatterDashboardSummary,
  fetchTodayView,
  type TodayDeadline,
  type TodayDraftInReview,
  type TodayHearing,
  type TodayInvoice,
  type TodayIpCoverageAction,
  type TodayStreamKey,
  type TodayTask,
  type TodayView,
} from "@/lib/api/endpoints";
import type { CompanySummary, Matter } from "@/lib/api/schemas";
import { useCapability, useRole } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import {
  codeLabel,
  DRAFT_TYPE_LABELS,
  FORUM_LEVEL_LABELS,
  INVOICE_STATUS_LABELS,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "@/lib/display-labels";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";
import { internalAppHref } from "@/lib/safe-href";
import { SHARED_EMPTY_STATES, SHARED_PAGE_NAMES } from "@/lib/shared-wording";
import { useSession } from "@/lib/use-session";

const TODAY_SECTION_IDS = new Set([
  "today-hearings",
  "today-deadlines",
  "today-tasks",
  "today-drafts",
  "today-ip",
  "today-invoices",
]);

const SECTION_FOCUS_CLASS =
  "scroll-mt-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:rounded-[var(--radius-md)]";

function focusTodaySection(sectionId: string) {
  const target = document.getElementById(sectionId);
  if (!target) return;
  target.scrollIntoView?.({ behavior: "smooth", block: "start" });
  target.focus({ preventScroll: true });
}

type SetupState = {
  dismissed: boolean;
  done: string[];
};

function setupStorageKey(slug: string | undefined): string {
  return `caseops.finish_setup.v1:${slug ?? "default"}`;
}

function readSetupState(key: string): SetupState {
  if (typeof window === "undefined") return { dismissed: false, done: [] };
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { dismissed: false, done: [] };
    const parsed = JSON.parse(raw) as Partial<SetupState>;
    return {
      dismissed: Boolean(parsed.dismissed),
      done: Array.isArray(parsed.done)
        ? parsed.done.filter((item): item is string => typeof item === "string")
        : [],
    };
  } catch {
    return { dismissed: false, done: [] };
  }
}

function writeSetupState(key: string, next: SetupState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function TodayCockpit() {
  const session = useSession();
  const dashboardQuery = useQuery({
    queryKey: ["matters", "dashboard-summary"],
    queryFn: () => fetchMatterDashboardSummary({ upcoming_limit: 50, recent_limit: 5 }),
    enabled: session.status === "authenticated",
  });
  const todayQuery = useQuery({
    queryKey: ["today", { horizon: 7 }],
    queryFn: () => fetchTodayView({ horizonDays: 7 }),
    enabled: session.status === "authenticated",
  });

  const summary = dashboardQuery.data;
  const role = useRole();
  const canManageUsers = useCapability("company:manage_users");
  const companyType = session.context?.company?.company_type;
  const companySlug = session.context?.company?.slug;
  const seesNoMatters = dashboardQuery.isSuccess && (summary?.total_visible_count ?? 0) === 0;
  const checkingEmpty = dashboardQuery.isPending || (seesNoMatters && dashboardQuery.isFetching);
  const emptyWorkspace = seesNoMatters && !dashboardQuery.isFetching && role === "owner";
  const hasVisibleMatters = (summary?.total_visible_count ?? 0) > 0;
  const upcomingMatters = summary?.upcoming_hearings ?? [];
  const recent = summary?.recent_matters ?? [];
  const today = todayQuery.data;

  const storageKey = setupStorageKey(companySlug);
  const [setupState, setSetupState] = useState<SetupState>(() => readSetupState(storageKey));

  useEffect(() => {
    setSetupState(readSetupState(storageKey));
  }, [storageKey]);

  const setupSteps = useMemo(
    () => [
      { id: "imports", label: "Import matters or documents", href: "/app/imports" },
      { id: "calendar", label: "Connect calendar", href: "/app/calendar" },
      ...(canManageUsers
        ? [{ id: "invite", label: "Invite team", href: "/app/admin/employees" }]
        : []),
      { id: "assistant", label: "Ask Workspace", href: "/app/assistant" },
    ],
    [canManageUsers],
  );

  const allSetupDone = setupSteps.every((step) => setupState.done.includes(step.id));
  const showFinishSetup =
    !checkingEmpty &&
    !emptyWorkspace &&
    !dashboardQuery.isError &&
    hasVisibleMatters &&
    !setupState.dismissed &&
    !allSetupDone;

  const toggleSetupStep = (stepId: string) => {
    setSetupState((prev) => {
      const done = prev.done.includes(stepId)
        ? prev.done.filter((id) => id !== stepId)
        : [...prev.done, stepId];
      const next = { ...prev, done };
      writeSetupState(storageKey, next);
      return next;
    });
  };

  const dismissSetup = () => {
    setSetupState((prev) => {
      const next = { ...prev, dismissed: true };
      writeSetupState(storageKey, next);
      return next;
    });
  };

  const hearingsThisWeek =
    summary?.hearings_next_7_days_count ?? (today?.hearings_next_7d?.length ?? 0);
  const tasks = streamCount(today, "tasks_due_or_overdue");
  const overdueTasks = (today?.tasks_due_or_overdue ?? []).filter((task) => task.overdue).length;
  const deadlines = streamCount(today, "deadlines_next_7d");
  const overdueDeadlines = (today?.deadlines_next_7d ?? []).filter(
    (deadline) => deadline.days_until < 0,
  ).length;
  const drafts = streamCount(today, "drafts_in_review");
  const ipActions = streamCount(today, "ip_coverage_actions");
  const invoices = streamCount(today, "overdue_invoices");

  const fromToday = (stream: Stream, hint: string, sectionId: string) => ({
    value: todayQuery.isSuccess ? stream.label : "—",
    hint: todayQuery.isPending ? "Loading" : todayQuery.isError ? "Could not load" : hint,
    href: `#${sectionId}`,
    sectionId,
  });

  const dueHint = (stream: Stream, overdue: number, none: string, noneOverdue: string) =>
    stream.count === 0
      ? none
      : stream.capped
        ? "Showing capped list below"
        : overdue > 0
          ? `${overdue} overdue`
          : noneOverdue;

  const tiles: Tile[] = [
    {
      key: "hearings",
      label: "Hearings this week",
      value: dashboardQuery.isSuccess
        ? String(hearingsThisWeek)
        : todayQuery.isSuccess
          ? streamCount(today, "hearings_next_7d").label
          : "—",
      hint: dashboardQuery.isPending
        ? "Loading"
        : dashboardQuery.isError
          ? "Could not load"
          : hearingsThisWeek > 0
            ? "Across your open matters"
            : "Nothing scheduled in the next 7 days",
      href: "#today-hearings",
      sectionId: "today-hearings",
    },
    {
      key: "deadlines",
      label: "Deadlines due or overdue",
      ...fromToday(
        deadlines,
        dueHint(deadlines, overdueDeadlines, "None in the next 7 days", "Due in the next 7 days"),
        "today-deadlines",
      ),
    },
    {
      key: "tasks",
      label: "Tasks due or overdue",
      ...fromToday(
        tasks,
        dueHint(tasks, overdueTasks, "Nothing due", "None overdue"),
        "today-tasks",
      ),
    },
    {
      key: "drafts",
      label: "Drafts to review",
      ...fromToday(
        drafts,
        drafts.count > 0 ? "Waiting for a reviewer" : "None waiting",
        "today-drafts",
      ),
    },
    ...(ipActions.count > 0
      ? [
          {
            key: "ip",
            label: "IP deadlines needing you",
            ...fromToday(ipActions, "To decide or acknowledge", "today-ip"),
          },
        ]
      : []),
    ...(invoices.count > 0
      ? [
          {
            key: "invoices",
            label: "Overdue invoices",
            ...fromToday(invoices, "Past their due date", "today-invoices"),
          },
        ]
      : []),
  ];

  const portfolioLine =
    summary && summary.total_visible_count > 0
      ? `${plural(summary.active_matters_count, "active matter")}, ${summary.intake_matters_count} in intake, ${summary.total_visible_count} in this workspace.`
      : "Hearings, deadlines, tasks, and drafts across your matters, prioritised by urgency.";

  const somethingWaiting = tiles.some(
    (tile) => tile.key !== "hearings" && /^[1-9]/.test(tile.value),
  );

  const hasAnyTodayItems = Boolean(
    today &&
      ((today.hearings_next_7d?.length ?? 0) > 0 ||
        upcomingMatters.length > 0 ||
        (today.deadlines_next_7d?.length ?? 0) > 0 ||
        (today.tasks_due_or_overdue?.length ?? 0) > 0 ||
        (today.drafts_in_review?.length ?? 0) > 0 ||
        (today.ip_coverage_actions?.length ?? 0) > 0 ||
        (today.overdue_invoices?.length ?? 0) > 0),
  );

  useEffect(() => {
    if (!hasAnyTodayItems) return;
    const focusFromHash = () => {
      const raw = window.location.hash.replace(/^#/, "");
      if (!raw || !TODAY_SECTION_IDS.has(raw)) return;
      focusTodaySection(raw);
    };
    focusFromHash();
    window.addEventListener("hashchange", focusFromHash);
    return () => window.removeEventListener("hashchange", focusFromHash);
  }, [hasAnyTodayItems]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={SHARED_PAGE_NAMES.today}
        description={
          emptyWorkspace ? "Your workspace is ready. It has no matters yet." : portfolioLine
        }
        actions={
          emptyWorkspace || checkingEmpty ? undefined : (
            <Button href="/app/matters">
              Open matters <ArrowUpRight className="h-4 w-4" aria-hidden />
            </Button>
          )
        }
      />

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
        <section
          aria-label="Needs you"
          data-testid="home-needs-you"
          style={{ "--tiles": tiles.length } as CSSProperties}
          className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-[var(--color-line)] shadow-[var(--shadow-soft)] lg:grid-cols-[repeat(var(--tiles),minmax(0,1fr))]"
        >
          {tiles.map(({ key, ...tile }) => (
            <StatTile key={key} testId={`home-tile-${key}`} {...tile} />
          ))}
        </section>
      )}

      {emptyWorkspace && somethingWaiting && today && ipActions.count > 0 ? (
        <IpCoverageActionsCard
          actions={today.ip_coverage_actions ?? []}
          truncated={!!today.stream_truncated?.ip_coverage_actions}
          limit={today.stream_limits?.ip_coverage_actions}
        />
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

          <div
            className={
              dashboardQuery.isError
                ? "flex flex-col gap-5"
                : "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]"
            }
          >
            <div className="flex min-w-0 flex-col gap-5">
              {todayQuery.isPending ? (
                <SkeletonGrid />
              ) : today ? (
                <TodayStreams
                  data={today}
                  upcomingMatters={upcomingMatters}
                  upcomingTotalCount={summary?.upcoming_hearings_total_count ?? upcomingMatters.length}
                />
              ) : null}
            </div>

            {dashboardQuery.isError ? null : (
              <aside aria-label="Workspace side panel" className="flex min-w-0 flex-col gap-5">
                <section aria-label="Recently opened">
                  <Card>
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
                        <EmptyState
                          icon={Briefcase}
                          title={SHARED_EMPTY_STATES.noMattersAssigned}
                          description="Ask an admin to add you to a matter."
                        />
                      ) : (
                        <ul className="flex flex-col">
                          {recent.map((matter) => {
                            const matterHref =
                              internalAppHref(`/app/matters/${encodeURIComponent(matter.id)}`) ??
                              "/app/matters";
                            return (
                              <li
                                key={matter.id}
                                className="border-b border-[var(--color-line-2)] last:border-0"
                              >
                                <Link
                                  href={matterHref}
                                  className="flex items-start justify-between gap-3 py-2 transition-colors hover:bg-[var(--color-bg-2)]"
                                >
                                  <div className="min-w-0">
                                    <div
                                      title={matter.title}
                                      className="line-clamp-2 text-sm font-semibold text-[var(--color-ink)]"
                                    >
                                      {matter.title}
                                    </div>
                                    <div
                                      title={matter.matter_code}
                                      className="truncate tabular-nums text-xs text-[var(--color-mute)]"
                                    >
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

                {showFinishSetup ? (
                  <Card data-testid="today-finish-setup">
                    <CardHeader className="flex-row items-start justify-between gap-3">
                      <div>
                        <CardTitle as="h2">Finish setup</CardTitle>
                        <CardDescription>
                          Optional steps that hide once completed or dismissed.
                        </CardDescription>
                      </div>
                      <button
                        type="button"
                        onClick={dismissSetup}
                        aria-label="Dismiss Finish setup"
                        className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--color-mute)] transition-colors hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-500)]"
                      >
                        Dismiss
                      </button>
                    </CardHeader>
                    <CardContent className="pt-0">
                      <ul className="flex flex-col gap-2">
                        {setupSteps.map((step) => {
                          const checked = setupState.done.includes(step.id);
                          return (
                            <li
                              key={step.id}
                              className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line-2)] px-2.5 py-2"
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm text-[var(--color-ink)]">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleSetupStep(step.id)}
                                  aria-label={`Mark ${step.label} done`}
                                  className="h-4 w-4 shrink-0 rounded border-[var(--color-line)] accent-[var(--color-brand-700)]"
                                />
                                <span
                                  className={
                                    checked ? "line-through text-[var(--color-mute)]" : undefined
                                  }
                                >
                                  {step.label}
                                </span>
                              </label>
                              <Link
                                href={step.href}
                                className="shrink-0 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                              >
                                Open
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </CardContent>
                  </Card>
                ) : null}
              </aside>
            )}
          </div>

          {!dashboardQuery.isPending ? (
            <WorkspaceActiveAlertsCard enabled={session.status === "authenticated"} />
          ) : null}
        </>
      )}
    </div>
  );
}

type TodayStreamEntry = {
  id: string;
  count: number;
  node: ReactNode;
};

function TodayStreams({
  data,
  upcomingMatters,
  upcomingTotalCount,
}: {
  data: TodayView;
  upcomingMatters: Matter[];
  upcomingTotalCount: number;
}) {
  const hearings = data.hearings_next_7d ?? [];
  const deadlines = data.deadlines_next_7d ?? [];
  const tasks = data.tasks_due_or_overdue ?? [];
  const drafts = data.drafts_in_review ?? [];
  const ipActions = data.ip_coverage_actions ?? [];
  const invoices = data.overdue_invoices ?? [];

  const allEmpty =
    hearings.length === 0 &&
    upcomingMatters.length === 0 &&
    tasks.length === 0 &&
    drafts.length === 0 &&
    invoices.length === 0 &&
    deadlines.length === 0 &&
    ipActions.length === 0;

  if (allEmpty) {
    return (
      <EmptyState
        icon={Sun}
        title={SHARED_EMPTY_STATES.todayClear}
        description="No upcoming hearings, no overdue tasks, no drafts pending review, no overdue invoices. Open a matter to start something."
      />
    );
  }

  const tr = data.stream_truncated;
  const lim = data.stream_limits;

  const baseStreams: TodayStreamEntry[] = [
    {
      id: "today-hearings",
      count: hearings.length > 0 ? hearings.length : upcomingMatters.length,
      node: (
        <HearingsCard
          key="today-hearings"
          hearings={hearings}
          upcomingMatters={upcomingMatters}
          upcomingTotalCount={upcomingTotalCount}
          truncated={!!tr?.hearings_next_7d}
          limit={lim?.hearings_next_7d}
        />
      ),
    },
    {
      id: "today-deadlines",
      count: deadlines.length,
      node: (
        <DeadlinesCard
          key="today-deadlines"
          deadlines={deadlines}
          truncated={!!tr?.deadlines_next_7d}
          limit={lim?.deadlines_next_7d}
        />
      ),
    },
    {
      id: "today-tasks",
      count: tasks.length,
      node: (
        <TasksCard
          key="today-tasks"
          tasks={tasks}
          truncated={!!tr?.tasks_due_or_overdue}
          limit={lim?.tasks_due_or_overdue}
        />
      ),
    },
    {
      id: "today-drafts",
      count: drafts.length,
      node: (
        <DraftsInReviewCard
          key="today-drafts"
          drafts={drafts}
          truncated={!!tr?.drafts_in_review}
          limit={lim?.drafts_in_review}
        />
      ),
    },
    ...(ipActions.length > 0
      ? [
          {
            id: "today-ip",
            count: ipActions.length,
            node: (
              <IpCoverageActionsCard
                key="today-ip"
                actions={ipActions}
                truncated={!!tr?.ip_coverage_actions}
                limit={lim?.ip_coverage_actions}
              />
            ),
          },
        ]
      : []),
    {
      id: "today-invoices",
      count: invoices.length,
      node: (
        <OverdueInvoicesCard
          key="today-invoices"
          invoices={invoices}
          truncated={!!tr?.overdue_invoices}
          limit={lim?.overdue_invoices}
        />
      ),
    },
  ];

  // Non-empty streams surface first in priority order; zero-count cards follow
  // so empty categories never push urgent items off the desktop viewport.
  const orderedStreams = [
    ...baseStreams.filter((stream) => stream.count > 0),
    ...baseStreams.filter((stream) => stream.count === 0),
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="today-streams-grid">
      {orderedStreams.map((stream) => stream.node)}
    </div>
  );
}

function TruncationNote({
  truncated,
  limit,
  ipCoverage = false,
}: {
  truncated?: boolean;
  limit?: number;
  ipCoverage?: boolean;
}) {
  if (!truncated) return null;
  if (ipCoverage) {
    return (
      <p
        className="mt-3 text-xs text-[var(--color-mute)]"
        data-testid="today-stream-truncated"
      >
        {limit ? `Showing the first ${limit}.` : "Showing a capped subset."} More
        available — review all{" "}
        <Link href="/app/ip#coverage-decisions" className="font-medium underline">
          coverage decisions
        </Link>{" "}
        and{" "}
        <Link
          href="/app/ip/docket#coverage-acknowledgements"
          className="font-medium underline"
        >
          acknowledgements
        </Link>
        .
      </p>
    );
  }
  return (
    <p
      className="mt-3 text-xs text-[var(--color-mute)]"
      data-testid="today-stream-truncated"
    >
      {limit ? `Showing the first ${limit}.` : "Showing a capped subset."} More
      available — open the matter list views to see everything.
    </p>
  );
}

function HearingsCard({
  hearings,
  upcomingMatters,
  upcomingTotalCount,
  truncated,
  limit,
}: {
  hearings: TodayHearing[];
  upcomingMatters: Matter[];
  upcomingTotalCount: number;
  truncated?: boolean;
  limit?: number;
}) {
  if (hearings.length === 0 && upcomingMatters.length === 0) {
    return (
      <Card
        id="today-hearings"
        tabIndex={-1}
        className={SECTION_FOCUS_CLASS}
        data-testid="today-hearings"
      >
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">
              <Gavel className="mr-2 inline-block h-4 w-4" aria-hidden />
              Hearings — next 7 days
            </CardTitle>
            <CardDescription>No hearings scheduled in the next week.</CardDescription>
          </div>
          <Button
            href="/app/hearings"
            variant="outline"
            size="sm"
            className="shrink-0 whitespace-nowrap"
          >
            Open hearings
          </Button>
        </CardHeader>
      </Card>
    );
  }

  if (hearings.length === 0 && upcomingMatters.length > 0) {
    return (
      <Card
        id="today-hearings"
        tabIndex={-1}
        className={SECTION_FOCUS_CLASS}
        data-testid="today-hearings"
      >
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">
              <Gavel className="mr-2 inline-block h-4 w-4" aria-hidden />
              Upcoming hearings ({upcomingMatters.length})
            </CardTitle>
            <CardDescription>
              Matters with a scheduled hearing, sorted by date.
            </CardDescription>
          </div>
          <Button
            href="/app/hearings"
            variant="outline"
            size="sm"
            className="shrink-0 whitespace-nowrap"
          >
            Open hearings
          </Button>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2 text-sm">
            {upcomingMatters.map((matter) => {
              const court =
                matter.court_name ??
                (codeLabel(matter.forum_level, FORUM_LEVEL_LABELS) || matter.matter_code);
              const matterHref =
                internalAppHref(`/app/matters/${encodeURIComponent(matter.id)}`) ??
                "/app/matters";
              return (
                <li
                  key={matter.id}
                  className="flex flex-col gap-0.5 rounded-md border border-[var(--color-line)] px-3 py-2"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <Link
                      href={matterHref}
                      className="font-medium text-[var(--color-ink)] hover:underline"
                    >
                      {matter.title}
                    </Link>
                    <span className="tabular-nums text-xs text-[var(--color-mute)]">
                      {formatLegalDate(matter.next_hearing_on)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-mute)]">
                    {matter.matter_code} · {court}
                  </p>
                </li>
              );
            })}
          </ul>
          {upcomingTotalCount > upcomingMatters.length ? (
            <p className="mt-3 text-xs text-[var(--color-mute)]">
              Showing {upcomingMatters.length} of {upcomingTotalCount} upcoming hearings. Open
              Hearings for exact-date filtering.
            </p>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      id="today-hearings"
      tabIndex={-1}
      className={SECTION_FOCUS_CLASS}
      data-testid="today-hearings"
    >
      <CardHeader className="flex-row items-start justify-between gap-4">
        <CardTitle as="h2">
          <Gavel className="mr-2 inline-block h-4 w-4" aria-hidden />
          Hearings — next 7 days ({hearings.length})
        </CardTitle>
        <Button
          href="/app/hearings"
          variant="outline"
          size="sm"
          className="shrink-0 whitespace-nowrap"
        >
          Open hearings
        </Button>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {hearings.map((h) => (
            <li
              key={h.id}
              className="flex flex-col gap-0.5 rounded-md border border-[var(--color-line)] px-3 py-2"
              data-testid={`today-hearing-${h.id}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <Link
                  href={`/app/matters/${encodeURIComponent(h.matter.id)}/hearings`}
                  className="font-medium text-[var(--color-ink)] hover:underline"
                >
                  {h.matter.matter_code} — {h.purpose}
                </Link>
                <span className="tabular-nums text-xs text-[var(--color-mute)]">
                  {formatLegalDate(h.hearing_on)}
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">
                {h.forum_name}
                {h.judge_name ? ` · ${h.judge_name}` : ""} · {h.matter.title}
              </p>
            </li>
          ))}
        </ul>
        <TruncationNote truncated={truncated} limit={limit} />
      </CardContent>
    </Card>
  );
}

function DeadlinesCard({
  deadlines,
  truncated,
  limit,
}: {
  deadlines: TodayDeadline[];
  truncated?: boolean;
  limit?: number;
}) {
  if (deadlines.length === 0) {
    return (
      <Card
        id="today-deadlines"
        tabIndex={-1}
        className={SECTION_FOCUS_CLASS}
        data-testid="today-deadlines"
      >
        <CardHeader>
          <CardTitle as="h2">
            <CalendarClock className="mr-2 inline-block h-4 w-4" aria-hidden />
            Deadlines — due &amp; overdue
          </CardTitle>
          <CardDescription>
            No statutory deadlines overdue or due in the next week.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card
      id="today-deadlines"
      tabIndex={-1}
      className={SECTION_FOCUS_CLASS}
      data-testid="today-deadlines"
    >
      <CardHeader>
        <CardTitle as="h2">
          <CalendarClock className="mr-2 inline-block h-4 w-4" aria-hidden />
          Deadlines — due &amp; overdue ({deadlines.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {deadlines.map((d) => {
            const isOverdue = d.days_until < 0;
            const timingLabel = isOverdue
              ? `${Math.abs(d.days_until)}d overdue`
              : d.days_until === 0
                ? "Due today"
                : `in ${d.days_until}d`;
            return (
              <li
                key={d.id}
                className="flex flex-col gap-0.5 rounded-md border border-[var(--color-line)] px-3 py-2"
                data-testid={`today-deadline-${d.id}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <Link
                    href={`/app/matters/${encodeURIComponent(d.matter.id)}/tasks?deadline=${encodeURIComponent(d.id)}`}
                    className="font-medium text-[var(--color-ink)] hover:underline"
                  >
                    {d.matter.matter_code} — {d.title}
                  </Link>
                  <span
                    className={
                      isOverdue
                        ? "tabular-nums inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]"
                        : d.days_until === 0
                          ? "tabular-nums inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-warning-700)]"
                          : "tabular-nums text-xs text-[var(--color-mute)]"
                    }
                  >
                    {isOverdue ? (
                      <StatusMarker tone="danger" />
                    ) : d.days_until === 0 ? (
                      <StatusMarker tone="warning" />
                    ) : null}
                    {timingLabel}
                  </span>
                </div>
                <p className="text-xs text-[var(--color-mute)]">
                  {formatLegalDate(d.due_on)} · {d.matter.title}
                </p>
              </li>
            );
          })}
        </ul>
        <TruncationNote truncated={truncated} limit={limit} />
      </CardContent>
    </Card>
  );
}

function TasksCard({
  tasks,
  truncated,
  limit,
}: {
  tasks: TodayTask[];
  truncated?: boolean;
  limit?: number;
}) {
  if (tasks.length === 0) {
    return (
      <Card
        id="today-tasks"
        tabIndex={-1}
        className={SECTION_FOCUS_CLASS}
        data-testid="today-tasks"
      >
        <CardHeader>
          <CardTitle as="h2">
            <CheckSquare className="mr-2 inline-block h-4 w-4" aria-hidden /> Tasks
          </CardTitle>
          <CardDescription>Nothing overdue or due in the next week.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card
      id="today-tasks"
      tabIndex={-1}
      className={SECTION_FOCUS_CLASS}
      data-testid="today-tasks"
    >
      <CardHeader>
        <CardTitle as="h2">
          <CheckSquare className="mr-2 inline-block h-4 w-4" aria-hidden />
          Tasks — overdue + due soon ({tasks.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {tasks.map((t) => (
            <li
              key={t.id}
              className="flex flex-col gap-0.5 rounded-md border border-[var(--color-line)] px-3 py-2"
              data-testid={`today-task-${t.id}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <Link
                  href={`/app/matters/${encodeURIComponent(t.matter.id)}/tasks?task=${encodeURIComponent(t.id)}`}
                  className="font-medium text-[var(--color-ink)] hover:underline"
                >
                  {t.matter.matter_code} — {t.title}
                </Link>
                <span
                  className={
                    t.overdue
                      ? "tabular-nums inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]"
                      : "tabular-nums text-xs text-[var(--color-mute)]"
                  }
                >
                  {t.overdue ? <StatusMarker tone="danger" /> : null}
                  {t.due_on
                    ? t.overdue
                      ? `overdue (${formatLegalDate(t.due_on)})`
                      : formatLegalDate(t.due_on)
                    : "no date"}
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">
                {codeLabel(t.priority, PRIORITY_LABELS)} ·{" "}
                {codeLabel(t.status, TASK_STATUS_LABELS)} · {t.matter.title}
              </p>
            </li>
          ))}
        </ul>
        <TruncationNote truncated={truncated} limit={limit} />
      </CardContent>
    </Card>
  );
}

function DraftsInReviewCard({
  drafts,
  truncated,
  limit,
}: {
  drafts: TodayDraftInReview[];
  truncated?: boolean;
  limit?: number;
}) {
  if (drafts.length === 0) {
    return (
      <Card
        id="today-drafts"
        tabIndex={-1}
        className={SECTION_FOCUS_CLASS}
        data-testid="today-drafts-in-review"
      >
        <CardHeader>
          <CardTitle as="h2">
            <ClipboardCheck className="mr-2 inline-block h-4 w-4" aria-hidden />
            Drafts pending review
          </CardTitle>
          <CardDescription>{SHARED_EMPTY_STATES.noDraftsWaiting}.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card
      id="today-drafts"
      tabIndex={-1}
      className={SECTION_FOCUS_CLASS}
      data-testid="today-drafts-in-review"
    >
      <CardHeader>
        <CardTitle as="h2">
          <ClipboardCheck className="mr-2 inline-block h-4 w-4" aria-hidden />
          Drafts pending review ({drafts.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {drafts.map((d) => (
            <li
              key={d.id}
              className="flex flex-col gap-0.5 rounded-md border border-[var(--color-line)] px-3 py-2"
              data-testid={`today-draft-${d.id}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <Link
                  href={`/app/matters/${encodeURIComponent(d.matter.id)}/drafts/${encodeURIComponent(d.id)}`}
                  className="font-medium text-[var(--color-ink)] hover:underline"
                >
                  {d.matter.matter_code} — {d.title}
                </Link>
                <span className="tabular-nums text-xs text-[var(--color-mute)]">
                  {codeLabel(d.template_type ?? d.draft_type, DRAFT_TYPE_LABELS)}
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">{d.matter.title}</p>
            </li>
          ))}
        </ul>
        <TruncationNote truncated={truncated} limit={limit} />
      </CardContent>
    </Card>
  );
}

function OverdueInvoicesCard({
  invoices,
  truncated,
  limit,
}: {
  invoices: TodayInvoice[];
  truncated?: boolean;
  limit?: number;
}) {
  if (invoices.length === 0) {
    return (
      <Card
        id="today-invoices"
        tabIndex={-1}
        className={SECTION_FOCUS_CLASS}
        data-testid="today-overdue-invoices"
      >
        <CardHeader>
          <CardTitle as="h2">
            <Receipt className="mr-2 inline-block h-4 w-4" aria-hidden />
            Overdue invoices
          </CardTitle>
          <CardDescription>Nothing overdue. Collections clean.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card
      id="today-invoices"
      tabIndex={-1}
      data-testid="today-overdue-invoices"
      className={SECTION_FOCUS_CLASS}
    >
      <CardHeader>
        <CardTitle as="h2">
          <AlertTriangle
            className="mr-2 inline-block h-4 w-4 text-[var(--color-danger-700)]"
            aria-hidden
          />
          Overdue invoices ({invoices.length})
        </CardTitle>
        <CardDescription>
          Invoices past their due date — chase or write off.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {invoices.map((inv) => (
            <li
              key={inv.id}
              className="flex flex-col gap-0.5 rounded-md border border-[var(--color-line)] px-3 py-2"
              data-testid={`today-invoice-${inv.id}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <Link
                  href={`/app/matters/${encodeURIComponent(inv.matter.id)}/billing`}
                  className="font-medium text-[var(--color-ink)] hover:underline"
                >
                  {inv.matter.matter_code} — {inv.invoice_number ?? "(no number)"}
                </Link>
                <span className="tabular-nums inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]">
                  <StatusMarker tone="danger" />
                  {formatAmount(inv.total_amount_minor, inv.currency)} · {inv.days_overdue}d
                  overdue
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">
                Due {formatLegalDate(inv.due_on)} ·{" "}
                {codeLabel(inv.status, INVOICE_STATUS_LABELS)} · {inv.matter.title}
              </p>
            </li>
          ))}
        </ul>
        <TruncationNote truncated={truncated} limit={limit} />
      </CardContent>
    </Card>
  );
}

function IpCoverageActionsCard({
  actions,
  truncated,
  limit,
}: {
  actions: TodayIpCoverageAction[];
  truncated: boolean;
  limit?: number;
}) {
  if (actions.length === 0) return null;
  const decisions = actions.filter((a) => a.kind === "decide_transfer").length;

  return (
    <Card
      id="today-ip"
      tabIndex={-1}
      className={`min-w-0 ${SECTION_FOCUS_CLASS}`}
      data-testid="today-ip-coverage-actions"
    >
      <CardHeader>
        <CardTitle as="h2">IP deadlines needing you</CardTitle>
        <CardDescription>
          {decisions
            ? `${decisions} colleague${decisions === 1 ? " is" : "s are"} waiting on your decision.`
            : "Acknowledging is what stops a critical deadline escalating."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-2">
        {actions.map((action) => (
          <Link
            key={action.coverage_id}
            href={
              action.kind === "decide_transfer"
                ? "/app/ip#coverage-decisions"
                : "/app/ip/docket#coverage-acknowledgements"
            }
            className="min-w-0 rounded-lg border border-[var(--color-line)] p-3 hover:bg-[var(--color-bg-2)]"
            data-testid={`today-ip-action-${action.coverage_id}`}
          >
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="break-words font-semibold">{action.docket_title}</span>
              {action.critical ? <Badge tone="warning">Critical</Badge> : null}
              <Badge tone={action.kind === "decide_transfer" ? "brand" : "neutral"}>
                {action.kind === "decide_transfer" ? "Decision needed" : "Acknowledge"}
              </Badge>
            </span>
            <span className="mt-1 block text-sm tabular-nums text-[var(--color-ink-2)]">
              {action.deadline_title ? `${action.deadline_title} · ` : ""}
              {action.due_on ? formatLegalDate(action.due_on) : "No due date recorded"}
              {action.days_until !== null && action.days_until !== undefined
                ? ` · ${action.days_until < 0 ? `${Math.abs(action.days_until)} days overdue` : `in ${action.days_until} days`}`
                : ""}
            </span>
            <span className="mt-1 block text-sm text-[var(--color-mute)]">
              {action.kind === "decide_transfer"
                ? `${action.responsible_label} holds this until you accept.`
                : "You hold this and have not acknowledged it."}
            </span>
          </Link>
        ))}
        <TruncationNote truncated={truncated} limit={limit} ipCoverage />
      </CardContent>
    </Card>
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
        detail:
          "Its title, a code, the practice area and the court. Everything else can be added later.",
      },
      {
        title: "Add its next hearing date",
        detail:
          "On the matter's Hearings tab. The date then shows here on Today, on the Calendar and in the Cause list.",
      },
      {
        title: "Upload its first document",
        detail:
          "On the matter's Documents tab. Orders, pleadings and notices can then be searched and used in drafts.",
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
        detail:
          "Record the contract or legal matter title, code, practice area and business unit. Stakeholders and outside counsel can be added anytime.",
      },
      {
        title: "Track compliance & notice deadlines",
        detail:
          "Add key filing, renewal or notice response dates so they appear here on Today and on your team Calendar.",
      },
      {
        title: "Upload governing agreements",
        detail:
          "Attach contracts, notices or policies on the Documents tab so they can be searched, reviewed and cited in drafts.",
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
        detail:
          "Enter the brief title, matter code, practice area and court. Client details and billing terms can follow later.",
      },
      {
        title: "Add your next hearing date",
        detail:
          "Record the upcoming listing on the Hearings tab so it tracks on Today, Calendar and your Cause list.",
      },
      {
        title: "Upload key pleadings or orders",
        detail:
          "Add the latest order or petition on the Documents tab to search authorities and draft directly from your file.",
      },
    ],
  },
};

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
                  className="w-6 shrink-0 tabular-nums text-xl font-medium text-[var(--color-ink)]"
                >
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-semibold text-[var(--color-ink)]">{step.title}</p>
                  <p className="max-w-2xl text-sm text-[var(--color-mute)]">{step.detail}</p>
                  {index === 0 ? (
                    <div className="mt-2">
                      <Button
                        href={NEW_MATTER_LINK}
                        className="min-h-11"
                        data-testid="home-first-steps-create"
                      >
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
  sectionId: string;
};

type Stream = { count: number; label: string; capped: boolean };

function streamCount(view: TodayView | undefined, key: TodayStreamKey): Stream {
  const count = view?.[key]?.length ?? 0;
  const capped = Boolean(view?.stream_truncated?.[key]);
  return { count, label: capped ? `${count}+` : String(count), capped };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function formatAmount(amountMinor: number, currency: string): string {
  return `${currency} ${(amountMinor / 100).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function StatTile({
  label,
  value,
  hint,
  href,
  sectionId,
  testId,
}: Omit<Tile, "key"> & { testId: string }) {
  return (
    <a
      href={href}
      data-testid={testId}
      onClick={(event) => {
        event.preventDefault();
        window.history.replaceState(null, "", `#${sectionId}`);
        focusTodaySection(sectionId);
      }}
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 bg-[var(--color-surface)] px-4 py-3.5 transition-colors last:odd:col-span-2 hover:bg-[var(--color-bg-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-brand-500)] lg:last:odd:col-span-1"
    >
      <span className="col-start-2 row-start-1 text-sm font-semibold text-[var(--color-ink)]">
        {label}
      </span>
      <span className="col-start-1 row-start-1 tabular-nums text-xl font-semibold text-[var(--color-brand-700)]">
        {value}
      </span>
      <span className="col-start-2 row-start-2 text-xs text-[var(--color-mute)]">{hint}</span>
    </a>
  );
}

function SkeletonGrid() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-36 w-full" />
      <Skeleton className="h-36 w-full" />
      <Skeleton className="h-36 w-full" />
    </div>
  );
}
