"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, BellRing } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { fetchWorkspaceActiveAlerts, type WorkspaceActiveAlert } from "@/lib/api/endpoints";
import { formatLegalDateTime } from "@/lib/dates";
import { internalAppHref } from "@/lib/safe-href";

const ALERT_TYPE_LABEL: Record<WorkspaceActiveAlert["alert_type"], string> = {
  new_order: "New order",
  hearing_update: "Hearing update",
  related_matter: "Related matter",
  court_update: "Court update",
  hearing_suggestion: "Hearing date suggested",
};

const SOURCE_LABEL: Record<WorkspaceActiveAlert["source"], string> = {
  ecourts: "eCourts",
  workspace: "Workspace",
  court_order: "Court order",
};

/**
 * Workspace-connected Active Alerts card (MOM-003).
 *
 * Surfaces strictly updates connected to visible matters in the current workspace
 * (eCourts updates, new orders, pending hearing suggestions, and newly identified
 * related matters) — never unrelated general court news.
 */
export function WorkspaceActiveAlertsCard({
  enabled = true,
  limit = 12,
}: {
  enabled?: boolean;
  limit?: number;
}) {
  const alertsQuery = useQuery({
    queryKey: ["matters", "active-alerts", { limit }],
    queryFn: () => fetchWorkspaceActiveAlerts(limit),
    enabled,
  });

  const data = alertsQuery.data;
  const alerts = data?.alerts ?? [];

  return (
    <Card data-testid="workspace-active-alerts-card">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle as="h2" className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-[var(--color-brand-600)]" aria-hidden />
            Active alerts
          </CardTitle>
          <CardDescription>
            eCourts updates, new orders, hearing changes, and related matters connected to your workspace matters.
          </CardDescription>
        </div>
        <Button href="/app/case-tracking" variant="outline" size="sm" className="shrink-0 whitespace-nowrap">
          Case tracking
        </Button>
      </CardHeader>
      <CardContent>
        {alertsQuery.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : alerts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--color-line)] bg-[var(--color-bg-2)]/50 px-4 py-4 text-sm text-[var(--color-mute)]">
            No active alerts for your workspace matters yet. Bookmark your matters by CNR in{" "}
            <Link href="/app/case-tracking" className="font-medium text-[var(--color-brand-700)] hover:underline">
              Case tracking
            </Link>{" "}
            to receive automatic eCourts hearing, order, and related-matter updates here.
          </div>
        ) : (
          <ul className="divide-y divide-[var(--color-line-2)]" data-testid="workspace-active-alerts-list">
            {alerts.map((alert) => {
              const targetHref = internalAppHref(alert.href) ?? `/app/matters/${encodeURIComponent(alert.matter_id)}`;
              return (
                <li key={alert.id} className="py-3 first:pt-0 last:pb-0">
                  <Link
                    href={targetHref}
                    className="group flex items-start justify-between gap-3 rounded-md p-1.5 transition-colors hover:bg-[var(--color-bg-2)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={alert.severity === "high" ? "warning" : "neutral"}>
                          {ALERT_TYPE_LABEL[alert.alert_type]}
                        </Badge>
                        <Badge tone="neutral">{SOURCE_LABEL[alert.source]}</Badge>
                        <span className="font-mono text-xs text-[var(--color-mute)]">
                          {alert.matter_code}
                        </span>
                        {alert.court_name ? (
                          <span className="text-xs text-[var(--color-mute)]">· {alert.court_name}</span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-sm font-medium text-[var(--color-ink)] group-hover:text-[var(--color-brand-700)]">
                        {alert.title}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[var(--color-ink-2)]">
                        {alert.summary}
                      </p>
                      <div className="mt-1 text-[11px] text-[var(--color-mute)]">
                        {alert.matter_title} · {formatLegalDateTime(alert.occurred_at)}
                      </div>
                    </div>
                    <ArrowUpRight className="mt-1 h-4 w-4 shrink-0 text-[var(--color-mute)] group-hover:text-[var(--color-brand-700)]" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
