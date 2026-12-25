"use client";

// PG-004 follow-up (2026-05-01) — per-matter Next-action card.
// Renders the single highest-priority item demanding attention on
// THIS matter as a prominent CTA at the top of the cockpit. Pulls
// from /api/matters/{id}/next-action.

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Clock, Sun } from "lucide-react";
import Link from "next/link";

import { Card, CardContent } from "@/components/ui/Card";
import { fetchMatterNextAction, type NextAction } from "@/lib/api/endpoints";
import { useSequencedQuerySettled } from "@/lib/use-sequenced-query-settled";
import { internalAppHref } from "@/lib/safe-href";

export function NextActionCard({
  matterId,
  embeddedAction,
  hasEmbeddedAction = false,
  loadEnabled = true,
  onLoadSettled,
}: {
  matterId: string;
  embeddedAction?: NextAction | null;
  hasEmbeddedAction?: boolean;
  loadEnabled?: boolean;
  onLoadSettled?: () => void;
}) {
  const shouldFetch = loadEnabled && !hasEmbeddedAction;
  const query = useQuery({
    queryKey: ["matter", matterId, "next-action"],
    queryFn: ({ signal }) => fetchMatterNextAction(matterId, { signal }),
    enabled: shouldFetch,
  });
  useSequencedQuerySettled({
    enabled: loadEnabled,
    identity: matterId,
    settled: hasEmbeddedAction || query.isFetched,
    onSettled: onLoadSettled,
  });

  if (!hasEmbeddedAction && (query.isPending || query.isError)) return null;
  const action = hasEmbeddedAction ? (embeddedAction ?? null) : query.data;
  if (!action) return null;

  const tone =
    action.severity === "urgent"
      ? "border-[var(--color-line)]"
      : action.severity === "soon"
        ? "border-[var(--color-line)]"
        : "border-[var(--color-line)] bg-[var(--color-bg-2)]";

  const Icon =
    action.severity === "urgent" ? AlertTriangle : action.severity === "soon" ? Clock : Sun;
  const iconTone =
    action.severity === "urgent"
      ? "text-[var(--color-danger-700)]"
      : action.severity === "soon"
        ? "text-[var(--color-warning-700)]"
        : "text-[var(--color-brand-700)]";

  return (
    <Card className={tone} data-testid="matter-next-action">
      <CardContent className="flex items-start gap-3 py-4">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconTone}`} aria-hidden />
        <div className="flex-1">
          <p className="text-xs font-semibold text-[var(--color-mute)]">
            Next action
          </p>
          <p className="mt-0.5 text-sm font-semibold text-[var(--color-ink)]">
            {action.label}
          </p>
          <p className="mt-0.5 text-xs text-[var(--color-mute)]">{action.detail}</p>
        </div>
        <Link
          href={internalAppHref(action.href) ?? `/app/matters/${encodeURIComponent(matterId)}`}
          className="inline-flex items-center gap-1 self-center rounded-md border border-[var(--color-line)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
          data-testid="matter-next-action-go"
        >
          Open <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </CardContent>
    </Card>
  );
}
