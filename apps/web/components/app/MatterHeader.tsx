"use client";

import { ArrowLeft, Banknote, Briefcase, Gavel, Scale, User } from "lucide-react";
import Link from "next/link";

import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";
import { CourtName } from "@/components/matters/CourtName";
import { MatterActionsMenu } from "@/components/matters/MatterActionsMenu";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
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
  const facts: { icon: typeof Briefcase; label: string; value: string }[] = [
    { icon: Briefcase, label: "Code", value: matter.matter_code },
    { icon: Scale, label: "Forum", value: forumLabel ?? "—" },
    { icon: Gavel, label: "Next hearing", value: formatDate(matter.next_hearing_on) },
    { icon: User, label: "Client", value: matter.client_name ?? "—" },
    {
      icon: Banknote,
      label: "Claim",
      value: formatClaimAmount(matter.claim_amount_minor, matter.claim_currency),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/app/matters"
        className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> All matters
      </Link>

      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={matter.status} />
            {matter.practice_area ? (
              <span className="inline-flex items-center rounded-full border border-[var(--color-line)] bg-white px-2.5 py-0.5 text-xs font-medium text-[var(--color-ink-2)]">
                {matter.practice_area}
              </span>
            ) : null}
            {matter.has_stay ? <Badge tone="warning">Stay active</Badge> : null}
            {matter.has_interim_order ? (
              <Badge tone="brand">Interim order</Badge>
            ) : null}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)] md:text-3xl">
            {matter.title}
          </h1>
          {matter.opposing_party ? (
            <p className="text-sm text-[var(--color-mute)]">
              {matter.client_name ?? "Client"} <span className="opacity-60">v.</span>{" "}
              {matter.opposing_party}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-stretch gap-2 md:items-end">
          <CourtName
            name={matter.court_name}
            websiteUrl={matter.court_website_url}
            fallback="No court"
            variant="badge"
            className="self-start md:self-end"
            testId="matter-court-badge"
          />
          <MatterTeamPicker
            matterId={matter.id}
            currentTeamId={matter.team_id}
            expectedUpdatedAt={matter.updated_at}
            disabled={matter.status === "disposed"}
          />
          <MatterActionsMenu matter={matter} />
        </div>
      </div>

      {/* On a phone five stacked tiles pushed the tabs a full screen down,
          and on a tablet, beside the sidebar, five tiles in a row cut their
          values off. Below a laptop width the facts share one card, two to a
          row with no icons and values that wrap; from a laptop up they are
          the five tiles exactly as before. */}
      <dl
        data-testid="matter-header-facts"
        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-[var(--color-line)] bg-white px-4 py-3 lg:grid-cols-5 lg:gap-2 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0"
      >
        {facts.map((fact) => (
          // A list of terms may hold only the term and its value inside each
          // group, so the icon rides inside the term, placed where it was:
          // in the tile's left margin, centred on the two lines.
          <div
            key={fact.label}
            className={cn(
              "relative flex min-w-0 flex-col justify-center lg:min-h-[3.875rem] lg:rounded-xl lg:border lg:border-[var(--color-line)] lg:bg-white lg:py-3 lg:pl-16 lg:pr-4",
            )}
          >
            <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--color-mute-2)]">
              <span
                aria-hidden
                className="absolute left-4 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg bg-[var(--color-bg)] text-[var(--color-ink-3)] lg:inline-flex"
              >
                <fact.icon className="h-4 w-4" />
              </span>
              {fact.label}
            </dt>
            <dd className="break-words text-sm font-medium text-[var(--color-ink)] lg:truncate">
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
