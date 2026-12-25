"use client";

// PG-004 (2026-05-01) — Today cockpit. Pulls hearings + tasks +
// drafts in review + overdue invoices + deadlines into a single
// prioritised feed. Replaces the "open the matters list and remember
// what's hot" workflow.

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckSquare,
  ClipboardCheck,
  FileText,
  Gavel,
  Receipt,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusMarker } from "@/components/ui/StatusMarker";
import {
  type TodayDeadline,
  type TodayDraftInReview,
  type TodayHearing,
  type TodayInvoice,
  type TodayTask,
  type TodayView,
  fetchTodayView,
  type TodayIpCoverageAction,
} from "@/lib/api/endpoints";
import { formatLegalDate } from "@/lib/dates";
import {
  codeLabel,
  DRAFT_TYPE_LABELS,
  INVOICE_STATUS_LABELS,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "@/lib/display-labels";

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

export default function TodayPage() {
  const query = useQuery({
    queryKey: ["today", { horizon: 7 }],
    queryFn: () => fetchTodayView({ horizonDays: 7 }),
  });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Workspace"
        title="Today"
        description="Hearings, tasks, drafts pending review, overdue invoices, and deadlines — all your matters, prioritised by urgency."
      />

      {query.isPending ? (
        <SkeletonGrid />
      ) : query.isError ? (
        <QueryErrorState
          title="Could not load Today feed"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : query.data ? (
        <TodayBody data={query.data} />
      ) : null}
    </div>
  );
}

type TodayStreamEntry = {
  id: string;
  label: string;
  count: number;
  node: ReactNode;
};

function TodayBody({ data }: { data: TodayView }) {
  const hearings = data.hearings_next_7d ?? [];
  const deadlines = data.deadlines_next_7d ?? [];
  const tasks = data.tasks_due_or_overdue ?? [];
  const drafts = data.drafts_in_review ?? [];
  const ipActions = data.ip_coverage_actions ?? [];
  const invoices = data.overdue_invoices ?? [];

  const allEmpty =
    hearings.length === 0 &&
    tasks.length === 0 &&
    drafts.length === 0 &&
    invoices.length === 0 &&
    deadlines.length === 0 &&
    ipActions.length === 0;

  useEffect(() => {
    if (allEmpty) return;
    const focusFromHash = () => {
      const raw = window.location.hash.replace(/^#/, "");
      if (!raw || !TODAY_SECTION_IDS.has(raw)) return;
      focusTodaySection(raw);
    };
    focusFromHash();
    window.addEventListener("hashchange", focusFromHash);
    return () => window.removeEventListener("hashchange", focusFromHash);
  }, [allEmpty]);

  if (allEmpty) {
    return (
      <EmptyState
        icon={Sun}
        title="Nothing demanding attention today"
        description="No upcoming hearings, no overdue tasks, no drafts pending review, no overdue invoices. Open a matter to start something."
      />
    );
  }

  const tr = data.stream_truncated;
  const lim = data.stream_limits;

  const baseStreams: TodayStreamEntry[] = [
    {
      id: "today-hearings",
      label: "Hearings",
      count: hearings.length,
      node: (
        <HearingsCard
          key="today-hearings"
          hearings={hearings}
          truncated={!!tr?.hearings_next_7d}
          limit={lim?.hearings_next_7d}
        />
      ),
    },
    {
      id: "today-deadlines",
      label: "Deadlines",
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
      label: "Tasks",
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
      label: "Drafts",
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
            label: "IP coverage",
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
      label: "Overdue invoices",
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
    <div className="flex flex-col gap-4">
      <nav
        aria-label="Today sections"
        data-testid="today-section-nav"
        className="flex flex-wrap items-center gap-2"
      >
        {orderedStreams.map((stream) => (
          <a
            key={stream.id}
            href={`#${stream.id}`}
            data-testid={`today-nav-${stream.id}`}
            onClick={(event) => {
              event.preventDefault();
              window.history.replaceState(null, "", `#${stream.id}`);
              focusTodaySection(stream.id);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-500)] ${
              stream.count > 0
                ? "border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
                : "border-[var(--color-line)] bg-[var(--color-bg)] text-[var(--color-mute)] hover:bg-[var(--color-bg-2)]"
            }`}
          >
            <span>{stream.label}</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                stream.count > 0
                  ? "bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                  : "bg-[var(--color-bg-2)] text-[var(--color-mute)]"
              }`}
            >
              {stream.count}
            </span>
          </a>
        ))}
      </nav>

      <div className="grid gap-5 lg:grid-cols-2" data-testid="today-streams-grid">
        {orderedStreams.map((stream) => stream.node)}
      </div>
    </div>
  );
}

// PG-perf (2026-05-16): a Today stream is capped server-side
// (MAX_PER_STREAM). When the cap is hit we show a quiet note so the
// user knows the screen isn't the full list — full pagination is a
// separate follow-up; the matters / hearings / calendar list views
// remain the unbounded source of truth.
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
  truncated,
  limit,
}: {
  hearings: TodayHearing[];
  truncated?: boolean;
  limit?: number;
}) {
  if (hearings.length === 0) {
    return (
      <Card id="today-hearings" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-hearings">
        <CardHeader>
          <CardTitle as="h2">
            <Gavel className="mr-2 inline-block h-4 w-4" aria-hidden />
            Hearings — next 7 days
          </CardTitle>
          <CardDescription>No hearings scheduled in the next week.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card id="today-hearings" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-hearings">
      <CardHeader>
        <CardTitle as="h2">
          <Gavel className="mr-2 inline-block h-4 w-4" aria-hidden />
          Hearings — next 7 days ({hearings.length})
        </CardTitle>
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
                <span className="tabular text-xs text-[var(--color-mute)]">
                  {formatDate(h.hearing_on)}
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">
                {h.forum_name}
                {h.judge_name ? ` · ${h.judge_name}` : ""} ·{" "}
                {h.matter.title}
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
      <Card id="today-deadlines" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-deadlines">
        <CardHeader>
          <CardTitle as="h2">
            <CalendarClock className="mr-2 inline-block h-4 w-4" aria-hidden />
            Deadlines — due &amp; overdue
          </CardTitle>
          <CardDescription>No statutory deadlines overdue or due in the next week.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card id="today-deadlines" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-deadlines">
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
                        ? "tabular inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]"
                        : d.days_until === 0
                          ? "tabular inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-warning-700)]"
                          : "tabular text-xs text-[var(--color-mute)]"
                    }
                  >
                    {isOverdue ? <StatusMarker tone="danger" /> : d.days_until === 0 ? <StatusMarker tone="warning" /> : null}
                    {timingLabel}
                  </span>
                </div>
                <p className="text-xs text-[var(--color-mute)]">
                  {formatDate(d.due_on)} · {d.matter.title}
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
      <Card id="today-tasks" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-tasks">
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
    <Card id="today-tasks" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-tasks">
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
                      ? "tabular inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]"
                      : "tabular text-xs text-[var(--color-mute)]"
                  }
                >
                  {t.overdue ? <StatusMarker tone="danger" /> : null}
                  {t.due_on
                    ? t.overdue
                      ? `overdue (${formatDate(t.due_on)})`
                      : formatDate(t.due_on)
                    : "no date"}
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">
                {codeLabel(t.priority, PRIORITY_LABELS)} · {codeLabel(t.status, TASK_STATUS_LABELS)} · {t.matter.title}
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
      <Card id="today-drafts" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-drafts-in-review">
        <CardHeader>
          <CardTitle as="h2">
            <ClipboardCheck className="mr-2 inline-block h-4 w-4" aria-hidden />
            Drafts pending review
          </CardTitle>
          <CardDescription>No drafts waiting for partner review.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card id="today-drafts" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-drafts-in-review">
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
                <span className="tabular text-xs text-[var(--color-mute)]">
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
      <Card id="today-invoices" tabIndex={-1} className={SECTION_FOCUS_CLASS} data-testid="today-overdue-invoices">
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
      className={`lg:col-span-2 ${SECTION_FOCUS_CLASS}`}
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
                <span className="tabular inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[var(--color-danger-700)]">
                  <StatusMarker tone="danger" />
                  {formatAmount(inv.total_amount_minor, inv.currency)} ·{" "}
                  {inv.days_overdue}d overdue
                </span>
              </div>
              <p className="text-xs text-[var(--color-mute)]">
                Due {formatDate(inv.due_on)} · {codeLabel(inv.status, INVOICE_STATUS_LABELS)} · {inv.matter.title}
              </p>
            </li>
          ))}
        </ul>
        <TruncationNote truncated={truncated} limit={limit} />
      </CardContent>
    </Card>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

function formatDate(iso: string): string {
  return formatLegalDate(iso);
}

function formatAmount(amountMinor: number, currency: string): string {
  return `${currency} ${(amountMinor / 100).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

// Suppress import-unused warnings for icons used dynamically above.
const _icons = [FileText];
void _icons;

/**
 * IP deadline coverage waiting on this user.
 *
 * Both rows are personal and time-bound, and neither reached this page before:
 * a transfer sat unseen while it blocked the colleague who offered it, and an
 * unacknowledged deadline could escalate without ever being surfaced here.
 *
 * The two kinds are labelled distinctly because they ask for different acts.
 */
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
              {action.due_on ? formatDate(action.due_on) : "No due date recorded"}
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
