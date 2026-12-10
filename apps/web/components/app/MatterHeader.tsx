"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";
import { CourtName } from "@/components/matters/CourtName";
import { MatterActionsMenu } from "@/components/matters/MatterActionsMenu";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { pageTitleClass } from "@/components/ui/PageHeader";
import { cn } from "@/lib/cn";
import type { WorkspaceMatter } from "@/lib/api/workspace-types";
import { formatLegalDate } from "@/lib/dates";
import { formatClaimAmount } from "@/lib/matter-claim";

const FORUM_LABEL: Record<string, string> = {
  lower_court: "Lower court",
  high_court: "High Court",
  supreme_court: "Supreme Court",
  tribunal: "Tribunal",
};

function formatDate(value: string | null | undefined): string {
  // next_hearing_on is a SQL Date — parse local to avoid the off-by-
  // one that new Date("YYYY-MM-DD") triggers in UTC-negative zones.
  return formatLegalDate(value, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function MatterHeader({ matter }: { matter: WorkspaceMatter }) {
  const forumLabel = matter.forum_level ? FORUM_LABEL[matter.forum_level] ?? matter.forum_level : null;
  // Codes, dates and amounts are set in the tabular face so they line up
  // with the same values in the lists.
  const facts: { label: string; value: string; tabular?: boolean }[] = [
    { label: "Code", value: matter.matter_code, tabular: true },
    { label: "Forum", value: forumLabel ?? "—" },
    { label: "Next hearing", value: formatDate(matter.next_hearing_on), tabular: true },
    { label: "Client", value: matter.client_name ?? "—" },
    {
      label: "Claim",
      value: formatClaimAmount(matter.claim_amount_minor, matter.claim_currency),
      tabular: true,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <Link
        href="/app/matters"
        className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> All matters
      </Link>

      {/* The title block and the facts under it read as one head: the double
          rule under the title is also the top rule of the facts. The team
          and the matter's menu sit beside the title only when the page
          column is wide enough to leave the title its room (56rem); on a
          tablet beside the sidebar they go under it. */}
      <div className="@container">
      <div className="rule-double flex flex-col gap-3 pb-4 @min-[56rem]:flex-row @min-[56rem]:items-end @min-[56rem]:justify-between @min-[56rem]:gap-6">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StatusBadge status={matter.status} />
            {matter.practice_area ? <Badge>{matter.practice_area}</Badge> : null}
            {matter.has_stay ? <Badge tone="warning">Stay active</Badge> : null}
            {matter.has_interim_order ? (
              <Badge tone="brand">Interim order</Badge>
            ) : null}
            <CourtName
              name={matter.court_name}
              websiteUrl={matter.court_website_url}
              fallback="No court"
              variant="badge"
              testId="matter-court-badge"
            />
          </div>
          <h1 className={pageTitleClass}>
            {matter.title}
          </h1>
          {matter.opposing_party ? (
            <p className="text-sm text-[var(--color-mute)]">
              {matter.client_name ?? "Client"} <span className="opacity-60">v.</span>{" "}
              {matter.opposing_party}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 @min-[56rem]:shrink-0 @min-[56rem]:justify-end">
          <MatterTeamPicker
            matterId={matter.id}
            currentTeamId={matter.team_id}
            expectedUpdatedAt={matter.updated_at}
            disabled={matter.status === "disposed"}
          />
          <MatterActionsMenu matter={matter} />
        </div>
      </div>

      {/* One ruled strip of five facts, no icons: two to a row on a phone
          or tablet, where values wrap, and one row from a laptop up. The 1px
          gaps show the strip's own colour as the lines between the cells. */}
      <dl
        data-testid="matter-header-facts"
        className="grid grid-cols-2 gap-px border-b border-[var(--color-rule)] bg-[var(--color-line)] lg:grid-cols-5"
      >
        {facts.map((fact) => (
          <div
            key={fact.label}
            className="flex min-w-0 flex-col justify-center gap-0.5 bg-[var(--color-bg)] px-3 py-2 odd:pl-0 last:odd:col-span-2 lg:odd:pl-3 lg:first:pl-0 lg:last:odd:col-span-1"
          >
            <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--color-mute)]">
              {fact.label}
            </dt>
            <dd
              className={cn(
                "break-words font-semibold text-[var(--color-ink)] lg:truncate",
                fact.tabular ? "font-mono text-[0.8125rem] font-medium" : "text-sm",
              )}
            >
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
      </div>
    </div>
  );
}
