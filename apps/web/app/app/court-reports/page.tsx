"use client";

import { useQuery } from "@tanstack/react-query";
import { PanelsTopLeft } from "lucide-react";
import Link from "next/link";

import { MattersViews } from "@/components/app/HubViews";
import { CustomCourtCardsSection } from "@/components/matters/CustomCourtCardsSection";
import { MatterPortfolioReportDialog } from "@/components/matters/MatterPortfolioReportDialog";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchMatterCourtCards,
  fetchMatterPortfolioHealth,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";

/**
 * Court monitoring and reports (/app/court-reports).
 *
 * Dedicated desktop and web surface for pinning custom court cards and
 * monitoring live actor-visible Pending, Disposed, Intake, and Total matter
 * counts across courts, forum levels, and practice areas.
 */
export default function CourtReportsPage() {
  const canCreateMatter = useCapability("matters:create");
  const healthQuery = useQuery({
    queryKey: ["matters", "portfolio-health"],
    queryFn: fetchMatterPortfolioHealth,
  });
  const cardsQuery = useQuery({
    queryKey: ["matters", "court-cards"],
    queryFn: () => fetchMatterCourtCards(),
  });

  const health = healthQuery.data;
  const pinnedCount = cardsQuery.data?.cards.length ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Court monitoring"
        description="Pin custom court cards to monitor live pending, disposed, intake, and total matters across your visible docket."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button href="/app/portfolio" variant="outline" size="sm">
              <PanelsTopLeft className="h-4 w-4" aria-hidden />
              Portfolio roll-up
            </Button>
            <MatterPortfolioReportDialog triggerLabel="Customise portfolio report" />
          </div>
        }
      />
      <MattersViews current="court-reports" />

      {healthQuery.isPending ? (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </section>
      ) : health ? (
        <section
          aria-label="Court monitoring summary"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <SummaryStatCard
            label="Pinned court cards"
            value={pinnedCount}
            hint={
              pinnedCount === 0
                ? "Pin a court below to start monitoring"
                : "Tracked courts and filter cards"
            }
            testId="court-reports-kpi-pinned"
          />
          <SummaryStatCard
            label="Total visible matters"
            value={health.total_visible_count}
            hint={`${health.active_matters_count.toLocaleString()} active`}
            href="/app/matters"
            testId="court-reports-kpi-total"
          />
          <SummaryStatCard
            label="In intake"
            value={health.intake_matters_count}
            hint="Matters awaiting activation"
            href="/app/intake"
            testId="court-reports-kpi-intake"
          />
          <SummaryStatCard
            label="Hearings next 7 days"
            value={health.hearings_next_7_days_count}
            hint="Across open matters"
            href="/app/today"
            testId="court-reports-kpi-hearings"
          />
        </section>
      ) : null}

      <CustomCourtCardsSection />

      {health && health.total_visible_count === 0 && canCreateMatter ? (
        <Card>
          <CardContent className="flex flex-col items-start justify-between gap-3 py-4 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-semibold text-[var(--color-ink)]">
                No matters recorded yet
              </p>
              <p className="mt-0.5 text-sm text-[var(--color-mute)]">
                You can pin courts now and counts will update automatically as soon as matters are added.
              </p>
            </div>
            <Button href={NEW_MATTER_LINK} size="sm">
              New matter
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function SummaryStatCard({
  label,
  value,
  hint,
  href,
  testId,
}: {
  label: string;
  value: number;
  hint: string;
  href?: string;
  testId: string;
}) {
  const content = (
    <Card className={href ? "h-full transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-bg-2)]/40" : "h-full"}>
      <CardContent className="flex flex-col gap-1 py-4">
        <div className="text-xs font-semibold text-[var(--color-mute-2)]">
          {label}
        </div>
        <div className="tabular text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
          {value.toLocaleString()}
        </div>
        <div className="text-xs text-[var(--color-mute)]">{hint}</div>
      </CardContent>
    </Card>
  );

  if (!href) {
    return <div data-testid={testId}>{content}</div>;
  }

  return (
    <Link
      href={href}
      data-testid={testId}
      className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
    >
      {content}
    </Link>
  );
}
