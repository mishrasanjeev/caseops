"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Briefcase,
  Gavel,
  LibraryBig,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { OpenJudgmentLink } from "@/components/app/OpenJudgmentLink";
import {
  SourceAction,
  type SourceActionContract,
} from "@/components/app/SourceAction";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { CappedList } from "@/components/ui/CappedList";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { fetchCourtProfile } from "@/lib/api/endpoints";
import { forumLevelLabel } from "@/lib/display-labels";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

export default function CourtProfilePage() {
  const params = useParams<{ id: string }>();
  const courtId = params.id;
  const [urlParams, setUrlParams] = useUrlQueryParams({ q: "" });
  const [judgeSearch, setJudgeSearch] = useState(urlParams.q);
  useEffect(() => {
    setJudgeSearch(urlParams.q);
  }, [urlParams.q]);
  // The judgment viewer reads authority text, which needs authorities:search;
  // a role without it is not offered a link the server would refuse.
  const canReadAuthorities = useCapability("authorities:search");
  const profileQuery = useQuery({
    queryKey: ["courts", courtId, "profile"],
    queryFn: () => fetchCourtProfile(courtId),
    enabled: Boolean(courtId),
    staleTime: 5 * 60 * 1000,
  });

  const normalizedJudgeSearch = judgeSearch.trim().toLowerCase();
  const profileJudges = profileQuery.data?.judges ?? [];
  const filteredJudges = useMemo(() => {
    if (!normalizedJudgeSearch) return profileJudges;
    return profileJudges.filter((judge) => {
      const searchable = [
        judge.honorific,
        judge.full_name,
        judge.current_position,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return searchable.includes(normalizedJudgeSearch);
    });
  }, [profileJudges, normalizedJudgeSearch]);

  if (profileQuery.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (profileQuery.isError) {
    return (
      <QueryErrorState
        title="Could not load court profile"
        error={profileQuery.error}
        onRetry={profileQuery.refetch}
      />
    );
  }
  const profile = profileQuery.data;
  if (!profile) return null;
  const viewerFrom = `/app/courts/${encodeURIComponent(profile.court.id)}`;

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/app/courts"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to courts
      </Link>

      <PageHeader
        eyebrow={forumLevelLabel(profile.court.forum_level)}
        title={profile.court.name}
        description={
          profile.court.jurisdiction
            ? `${profile.court.jurisdiction}${profile.court.seat_city ? ` · ${profile.court.seat_city}` : ""}`
            : profile.court.seat_city ?? profile.court.short_name
        }
      />

      <section className="grid gap-4 md:grid-cols-3">
        <KpiCard
          icon={Users}
          label="Judges on record"
          value={String(profile.judges.length)}
        />
        <KpiCard
          icon={Briefcase}
          label="Your matters here"
          value={String(profile.portfolio_matter_count)}
        />
        <KpiCard
          icon={LibraryBig}
          label="Authorities indexed"
          value={profile.authority_document_count.toLocaleString()}
        />
      </section>

      <Card data-testid="court-context-explorer">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Court Context Explorer
          </CardTitle>
          <CardDescription>
            {profile.analytics?.disclaimer ??
              "Descriptive historical context from indexed source records only; not legal advice, not a forecast, and not a forum-selection recommendation."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-3 md:grid-cols-3">
            <ContextStat
              label="Source records reviewed"
              value={(profile.analytics?.sample_size ?? 0).toLocaleString()}
            />
            <ContextStat
              label="Sample status"
              value={profile.analytics?.sample_size_label ?? "insufficient"}
            />
            <ContextStat
              label="Case list shown"
              value={(profile.analytics?.case_list.length ?? 0).toLocaleString()}
            />
          </div>

          {!profile.analytics || profile.analytics.sample_size === 0 ? (
            <EmptyState
              icon={LibraryBig}
              title="No indexed court context yet"
              description={
                profile.judges.length > 0
                  ? `Public judgments for ${profile.court.name} have not been bulk-ingested into the CaseOps authority corpus yet. Sitting judges (${profile.judges.length}) and your matters here (${profile.portfolio_matter_count}) remain available below; descriptive counts and source-backed decisions will appear automatically once authorities are indexed.`
                  : "No source records have been indexed for this court yet. Descriptive counts and source-backed decisions will appear here once authorities are indexed."
              }
            />
          ) : (
            <>
              {profile.analytics.limitations.length > 0 ? (
                <ul className="flex flex-col gap-1 text-xs text-[var(--color-mute)]">
                  {profile.analytics.limitations.map((item) => (
                    <li key={item}>- {item}</li>
                  ))}
                </ul>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <CountList
                  title="Practice area counts"
                  items={profile.analytics.practice_area_counts}
                />
                <CountList
                  title="Act / statute counts"
                  items={profile.analytics.statute_counts}
                />
              </div>

              <AuthorityCaseList
                title="Source-backed case list"
                items={profile.analytics.case_list}
                cap={6}
                viewerFrom={canReadAuthorities ? viewerFrom : null}
              />
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Judges</CardTitle>
            <CardDescription>
              Active judges recorded against this court.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {profile.judges.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No judges listed"
                description="The registry hasn't catalogued judges for this court yet."
              />
            ) : (
              <div className="flex flex-col gap-3">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-mute)]"
                    aria-hidden
                  />
                  <Input
                    value={judgeSearch}
                    onChange={(event) => {
                      const next = event.target.value;
                      setJudgeSearch(next);
                      setUrlParams({ q: next });
                    }}
                    placeholder="Search judges by name..."
                    aria-label="Search judges by name"
                    data-testid="court-judges-search"
                    className="pl-9"
                  />
                </div>
                {filteredJudges.length === 0 ? (
                  <p
                    className="py-6 text-center text-sm text-[var(--color-mute)]"
                    role="status"
                    data-testid="court-judges-empty"
                  >
                    No matching judges found
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--color-line-2)]">
                    {filteredJudges.map((judge) => (
                      <li key={judge.id} className="py-2.5">
                        <Link
                          href={`/app/courts/judges/${judge.id}`}
                          className="block hover:text-[var(--color-brand-600)]"
                        >
                          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                            <div className="text-sm font-medium text-[var(--color-ink)] hover:underline">
                              {judge.honorific ? `${judge.honorific} ` : ""}
                              {judge.full_name}
                            </div>
                            <span className="shrink-0 text-xs tabular text-[var(--color-mute)]">
                              {(judge.mapped_authority_count ?? 0).toLocaleString()} mapped
                            </span>
                          </div>
                          {judge.current_position ? (
                            <div className="text-xs text-[var(--color-mute)]">
                              {judge.current_position}
                            </div>
                          ) : null}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent authorities from this court</CardTitle>
            <CardDescription>
              Most recent judgments in the indexed corpus.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {profile.recent_authorities.length === 0 ? (
              <EmptyState
                icon={Gavel}
                title="No authorities indexed"
                description="This court has no judgments in the corpus yet. They'll appear here as the ingest catches up."
              />
            ) : (
              <ul className="flex flex-col gap-2" data-testid="court-recent-authorities">
                {profile.recent_authorities.map((authority) => (
                  <li
                    key={authority.id}
                    className="rounded-md border border-[var(--color-line)] bg-white p-3"
                  >
                    <div className="text-sm font-medium text-[var(--color-ink)]">
                      {authority.title}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                      {authority.decision_date ? (
                        <span>{formatLegalDate(authority.decision_date)}</span>
                      ) : null}
                      {authority.case_reference ? (
                        <span className="font-mono">· {authority.case_reference}</span>
                      ) : null}
                      {authority.neutral_citation ? (
                        <span className="font-mono">
                          · {authority.neutral_citation}
                        </span>
                      ) : null}
                    </div>
                    {canReadAuthorities ? (
                      <OpenJudgmentLink
                        authorityId={authority.id}
                        title={authority.title}
                        from={viewerFrom}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Briefcase;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 py-5">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-bg)] text-[var(--color-ink-3)]">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--color-mute-2)]">
            {label}
          </div>
          <div className="tabular text-xl font-semibold tracking-tight text-[var(--color-ink)]">
            {value}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function ContextStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[var(--color-line)] bg-white px-3 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--color-mute-2)]">
        {label}
      </div>
      <div className="mt-1 tabular text-lg font-semibold text-[var(--color-ink)]">
        {value}
      </div>
    </div>
  );
}

function CountList({
  title,
  items,
}: {
  title: string;
  items: { label: string; count: number }[];
}) {
  if (items.length === 0) {
    return (
      <div>
        <div className="mb-2 text-sm font-semibold text-[var(--color-ink)]">
          {title}
        </div>
        <div className="text-xs text-[var(--color-mute)]">
          No indexed metadata yet.
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-2 text-sm font-semibold text-[var(--color-ink)]">
        {title}
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li
            key={item.label}
            className="flex items-center justify-between rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm"
          >
            <span className="text-[var(--color-ink-2)]">{item.label}</span>
            <span className="tabular text-xs text-[var(--color-mute)]">
              {item.count}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AuthorityCaseList({
  title,
  items,
  cap,
  viewerFrom,
}: {
  title: string;
  cap: number;
  /** Where the viewer's Back link returns; null when the reader cannot open the viewer. */
  viewerFrom: string | null;
  items: {
    id: string;
    title: string;
    decision_date: string | null;
    case_reference: string | null;
    neutral_citation: string | null;
    source_reference: string | null;
    source_action: SourceActionContract;
    practice_area: string;
    summary_preview: string | null;
  }[];
}) {
  return (
    <div data-testid="court-source-case-list">
      <div className="mb-2 text-sm font-semibold text-[var(--color-ink)]">
        {title}
      </div>
      {items.length === 0 ? (
        <div className="text-xs text-[var(--color-mute)]">
          No indexed cases are available for this profile.
        </div>
      ) : (
        // The API returns the 25 most recent decisions (courts._ANALYTICS_CASE_LIST_LIMIT).
        <CappedList items={items} cap={cap} noun="cases" serverLimit={25} testId="authority-case-list-cap" className="mt-2">
          {(visibleItems) => (
        <ul className="flex flex-col gap-2">
          {visibleItems.map((authority) => (
            <li
              key={authority.id}
              className="rounded-md border border-[var(--color-line)] bg-white p-3"
            >
              <div className="text-sm font-medium text-[var(--color-ink)]">
                {authority.title}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                {authority.decision_date ? (
                  <span>{formatLegalDate(authority.decision_date)}</span>
                ) : null}
                <span>{authority.practice_area}</span>
                {authority.case_reference ? (
                  <span className="font-mono">{authority.case_reference}</span>
                ) : null}
                {authority.neutral_citation ? (
                  <span className="font-mono">{authority.neutral_citation}</span>
                ) : null}
              </div>
              {authority.summary_preview ? (
                <p className="mt-2 text-xs leading-5 text-[var(--color-mute)]">
                  {authority.summary_preview}
                </p>
              ) : null}
              {/* The stored source_reference is display data, never an href:
                  corpus ingest stores a bare PDF file name there. The case
                  opens in the judgment viewer; a verified official copy opens
                  only through the typed, audited source action. */}
              {viewerFrom || authority.source_action.state === "available" ? (
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                  {viewerFrom ? (
                    <OpenJudgmentLink
                      authorityId={authority.id}
                      title={authority.title}
                      from={viewerFrom}
                    />
                  ) : null}
                  {authority.source_action.state === "available" ? (
                    <SourceAction
                      action={authority.source_action}
                      compact
                      originSurface="other"
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
          )}
        </CappedList>
      )}
    </div>
  );
}
