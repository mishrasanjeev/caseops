"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  BarChart3,
  Briefcase,
  Building2,
  Gavel,
  Link2,
  Quote,
  Scale,
  Search,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { ResearchViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  ALIAS_KIND_LABELS,
  COUNSEL_DESIGNATION_LABELS,
  DISPOSITION_CODE_LABELS,
  SAMPLE_SOURCE_LABELS,
  fetchCounselFirmAnalytics,
  fetchJudgeContextAnalytics,
  fetchMotionVehicleAnalytics,
  listTribunalRegistry,
  parseTribunalOrder,
  resolveCitationAlias,
} from "@/lib/api/research-intel";
import { codeLabel, enumLabel } from "@/lib/display-labels";
import { useDebouncedValue, useUrlQueryParams } from "@/lib/use-url-query-state";

const SAMPLE_TRIBUNAL_ORDER = `NATIONAL COMPANY LAW TRIBUNAL, MUMBAI BENCH
C.P. (IB) No. 1245/MB/2023
CORAM:
Shri K.R. Saji Kumar, Hon'ble Member (Judicial)
Shri Sanjiv Dutt, Hon'ble Member (Technical)

ORDER
1. This Company Petition is filed under Section 7 of the Insolvency and Bankruptcy Code, 2016 read with Rule 4 of the AAA Rules by the Financial Creditor seeking initiation of CIRP.
2. Financial debt and default exceeding INR 1 Crore are established beyond doubt. The petition under Section 7 of the Insolvency and Bankruptcy Code, 2016 is hereby admitted.`;

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

type AnalyticsTab = "motions" | "judges" | "counsel";

function parseAnalyticsTab(value: string): AnalyticsTab {
  return value === "judges" || value === "counsel" ? value : "motions";
}

export default function LitigationAnalyticsPage() {
  const [urlParams, setUrlParams] = useUrlQueryParams({
    tab: "motions",
    court: "",
    judge: "",
  });
  const [activeTab, setActiveTab] = useState<AnalyticsTab>(() =>
    parseAnalyticsTab(urlParams.tab),
  );
  const [courtFilter, setCourtFilter] = useState<string>(urlParams.court);
  const [judgeSearch, setJudgeSearch] = useState<string>(urlParams.judge);
  const [counselSearch, setCounselSearch] = useState<string>("");
  const [motionFilter, setMotionFilter] = useState<string>("");

  useEffect(() => {
    setActiveTab(parseAnalyticsTab(urlParams.tab));
  }, [urlParams.tab]);
  useEffect(() => {
    setCourtFilter(urlParams.court);
  }, [urlParams.court]);
  useEffect(() => {
    setJudgeSearch(urlParams.judge);
  }, [urlParams.judge]);

  const debouncedCourtFilter = useDebouncedValue(courtFilter.trim(), 250);
  const debouncedJudgeSearch = useDebouncedValue(judgeSearch.trim(), 250);
  const debouncedCounselSearch = useDebouncedValue(counselSearch.trim(), 250);

  const [citationInput, setCitationInput] = useState<string>("AIR 2020 SC 450");
  const [tribunalDrawerOpen, setTribunalDrawerOpen] = useState<boolean>(false);
  const [orderText, setOrderText] = useState<string>(SAMPLE_TRIBUNAL_ORDER);
  const [tribunalHint, setTribunalHint] = useState<string>("");

  const motionsQuery = useQuery({
    queryKey: ["research-intel", "analytics-motions", debouncedCourtFilter, motionFilter],
    queryFn: () =>
      fetchMotionVehicleAnalytics({
        courtName: debouncedCourtFilter || undefined,
        motionCode: motionFilter || undefined,
      }),
    enabled: activeTab === "motions",
  });

  const judgesQuery = useQuery({
    queryKey: ["research-intel", "analytics-judges", debouncedJudgeSearch, debouncedCourtFilter],
    queryFn: () =>
      fetchJudgeContextAnalytics({
        judgeName: debouncedJudgeSearch || undefined,
        courtName: debouncedCourtFilter || undefined,
      }),
    enabled: activeTab === "judges",
  });

  const counselQuery = useQuery({
    queryKey: ["research-intel", "analytics-counsel", debouncedCounselSearch, debouncedCourtFilter],
    queryFn: () =>
      fetchCounselFirmAnalytics({
        query: debouncedCounselSearch || undefined,
        courtName: debouncedCourtFilter || undefined,
      }),
    enabled: activeTab === "counsel",
  });

  const tribunalsQuery = useQuery({
    queryKey: ["research-intel", "tribunals"],
    queryFn: listTribunalRegistry,
    staleTime: 30 * 60_000,
  });

  const aliasMutation = useMutation({
    mutationFn: (query: string) => resolveCitationAlias(query),
  });

  const parseOrderMutation = useMutation({
    mutationFn: () =>
      parseTribunalOrder({
        order_text: orderText,
        tribunal_hint: tribunalHint || null,
      }),
  });

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/app/courts"
          className="inline-flex items-center gap-1.5 text-sm text-[var(--color-mute)] hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to Courts & Judges directory
        </Link>

        <Button
          type="button"
          variant="secondary"
          data-testid="open-tribunal-drawer-btn"
          onClick={() => setTribunalDrawerOpen(true)}
        >
          <Building2 className="mr-1.5 h-4 w-4" aria-hidden />
          10-tribunal coverage &amp; order parser
        </Button>
      </div>

      <PageHeader
        title="Litigation analytics"
        description="Analyze motion grant rates with Wilson 95% confidence intervals, p25/p50/p75/p90 disposal duration quantiles, authoring vs. dissenting judge profiles with verbatim doctrinal quotes, entity-resolved counsel analytics, and 10-tribunal coverage."
      />
      <ResearchViews current="litigation-analytics" />

      {/* Parallel Citation Alias Resolver Widget */}
      <Card data-testid="citation-alias-resolver-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4" aria-hidden />
            Parallel citation alias crosswalk resolver
          </CardTitle>
          <CardDescription>
            Resolve any Indian parallel reporter (SCC, AIR, INSC, 2024:DHC:1234, SCR,
            SCALE, DLT, BomCR, ITR, CompCas, IBC) or docket number to its canonical
            authority and complete parallel citation cluster.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (citationInput.trim()) {
                aliasMutation.mutate(citationInput.trim());
              }
            }}
          >
            <div className="min-w-0 flex-1">
              <Label htmlFor="alias-resolver-input">Citation or docket query</Label>
              <Input
                id="alias-resolver-input"
                data-testid="alias-resolver-input"
                value={citationInput}
                onChange={(e) => setCitationInput(e.target.value)}
                placeholder="e.g., AIR 2020 SC 450, (2020) 5 SCC 100, 2024:DHC:1234..."
                className="mt-1"
              />
            </div>
            <Button
              type="submit"
              data-testid="alias-resolver-submit"
              disabled={aliasMutation.isPending || !citationInput.trim()}
            >
              <Search className="mr-1.5 h-4 w-4" aria-hidden />
              {aliasMutation.isPending ? "Resolving..." : "Resolve parallel aliases"}
            </Button>
          </form>

          {aliasMutation.isError ? (
            <p className="text-xs text-[var(--color-danger-700)]" role="alert">
              {apiErrorMessage(aliasMutation.error, "Could not resolve citation alias.")}
            </p>
          ) : null}

          {aliasMutation.data ? (
            <div
              className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm"
              data-testid="alias-resolver-result"
            >
              {aliasMutation.data.resolved ? (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--color-ink)]">
                      {aliasMutation.data.title}
                    </span>
                    <span className="text-xs text-[var(--color-mute)]">
                      {aliasMutation.data.court_name}
                      {aliasMutation.data.decision_year
                        ? ` · ${aliasMutation.data.decision_year}`
                        : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {aliasMutation.data.aliases.map((al) => (
                      <Badge
                        key={al.normalized_alias}
                        tone={al.is_primary ? "brand" : "neutral"}
                      >
                        {al.citation_display} ({codeLabel(al.alias_kind, ALIAS_KIND_LABELS)})
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-[var(--color-mute)]">
                  No authority matched <strong>{aliasMutation.data.query}</strong> in the local
                  corpus yet (normalized key:{" "}
                  <code className="tabular-nums text-xs">
                    {aliasMutation.data.normalized_query ?? "—"}
                  </code>
                  ).
                </p>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Global Forum Filter */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 sm:max-w-sm">
          <Label htmlFor="analytics-court-filter">Filter analytics by court or tribunal</Label>
          <Input
            id="analytics-court-filter"
            data-testid="analytics-court-filter"
            placeholder="All courts & tribunals (e.g., Supreme Court, Delhi High Court, NCLAT)"
            value={courtFilter}
            onChange={(e) => {
              const next = e.target.value;
              setCourtFilter(next);
              setUrlParams({ court: next });
            }}
            className="mt-1"
          />
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          if (next === "judges" || next === "counsel" || next === "motions") {
            setActiveTab(next);
            setUrlParams({ tab: next });
          }
        }}
      >
        <TabsList aria-label="Litigation analytics views" className="flex-wrap">
          <TabsTrigger value="motions" data-testid="analytics-tab-motions">
            <BarChart3 className="mr-1.5 h-4 w-4" aria-hidden />
            Motion grant rates &amp; duration quantiles
          </TabsTrigger>
          <TabsTrigger value="judges" data-testid="analytics-tab-judges">
            <Gavel className="mr-1.5 h-4 w-4" aria-hidden />
            Judge context &amp; doctrinal quotes
          </TabsTrigger>
          <TabsTrigger value="counsel" data-testid="analytics-tab-counsel">
            <Briefcase className="mr-1.5 h-4 w-4" aria-hidden />
            Counsel &amp; law firm analytics
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Motion Vehicles & Quantiles */}
        <TabsContent value="motions" className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">
                    Procedural vehicle outcomes, Wilson 95% CIs &amp; disposal quantiles
                  </CardTitle>
                  <CardDescription>
                    Empirical grant, partial-grant, and dismissal rates alongside filing-to-disposal
                    day quantiles (p25, median p50, p75, p90).
                  </CardDescription>
                </div>
                <div className="w-full sm:w-64">
                  <Label htmlFor="motion-code-select" className="sr-only">
                    Filter motion vehicle
                  </Label>
                  <select
                    id="motion-code-select"
                    data-testid="motion-code-select"
                    value={motionFilter}
                    onChange={(e) => setMotionFilter(e.target.value)}
                    className="flex h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)]"
                  >
                    <option value="">All 11 procedural vehicles</option>
                    <option value="cpc_o7_r11">CPC Order VII Rule 11</option>
                    <option value="cpc_o39_r1_2">CPC Order XXXIX Rules 1 & 2</option>
                    <option value="arb_s9">Arbitration Act Section 9</option>
                    <option value="arb_s11">Arbitration Act Section 11</option>
                    <option value="arb_s34">Arbitration Act Section 34</option>
                    <option value="ibc_s7">IBC Section 7</option>
                    <option value="ibc_s9">IBC Section 9</option>
                    <option value="bnss_s482">CrPC Section 482</option>
                    <option value="bnss_s528">BNSS Section 528</option>
                    <option value="art_226_writ">Constitution Article 226 Writ</option>
                    <option value="art_136_slp">Constitution Article 136 SLP</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {motionsQuery.isPending ? (
                <Skeleton className="h-64 w-full" />
              ) : motionsQuery.isError ? (
                <QueryErrorState
                  title="Could not load motion vehicle analytics"
                  error={motionsQuery.error}
                  onRetry={() => motionsQuery.refetch()}
                />
              ) : motionsQuery.data && motionsQuery.data.motions.length === 0 ? (
                <EmptyState
                  icon={Scale}
                  title="No motion analytics for this filter"
                  description="Clear the court filter to view empirical benchmarks across all procedural vehicles."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table
                    className="w-full min-w-[760px] border-collapse text-left text-sm"
                    data-testid="motions-analytics-table"
                  >
                    <thead>
                      <tr className="border-b border-[var(--color-rule)] text-xs font-semibold text-[var(--color-mute)]">
                        <th className="py-2.5 pr-3">Procedural Vehicle</th>
                        <th className="px-2 py-2.5 text-right">Decided</th>
                        <th className="px-2 py-2.5 text-right">Grant %</th>
                        <th className="px-2 py-2.5 text-right">Partial %</th>
                        <th className="px-2 py-2.5 text-right">Dismiss %</th>
                        <th className="px-2 py-2.5 text-right">Wilson 95% CI</th>
                        <th className="px-2 py-2.5 text-right">P25 / P50 / P75 / P90 (Days)</th>
                        <th className="pl-2 py-2.5 text-right">Dataset</th>
                      </tr>
                    </thead>
                    <tbody>
                      {motionsQuery.data?.motions.map((row) => (
                        <tr
                          key={row.motion_code}
                          data-testid={`motion-row-${row.motion_code}`}
                          className="border-b border-[var(--color-line-2)]"
                        >
                          <td className="py-3 pr-3 font-medium text-[var(--color-ink)]">
                            {row.motion_label}
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-xs">
                            {row.total_decided}
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-xs font-semibold text-[var(--color-success-700)]">
                            {pct(row.grant_rate)}
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-xs text-[var(--color-warning-700)]">
                            {pct(row.partial_grant_rate)}
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-xs text-[var(--color-danger-700)]">
                            {pct(row.dismissal_rate)}
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-xs text-[var(--color-mute)]">
                            [{pct(row.wilson_ci_lower)} – {pct(row.wilson_ci_upper)}]
                          </td>
                          <td className="px-2 py-3 text-right tabular-nums text-xs text-[var(--color-ink)]">
                            {row.p50_median_days !== null
                              ? `${row.p25_days}d / ${row.p50_median_days}d / ${row.p75_days}d / ${row.p90_days}d`
                              : "—"}
                          </td>
                          <td className="pl-2 py-3 text-right">
                            <Badge
                              tone={row.sample_source === "live_corpus" ? "success" : "neutral"}
                            >
                              {codeLabel(row.sample_source, SAMPLE_SOURCE_LABELS)}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2: Judge Context & Doctrinal Quotes */}
        <TabsContent value="judges" className="flex min-w-0 flex-col gap-4">
          <div className="max-w-md">
            <Label htmlFor="judge-search-input">Search judge by name</Label>
            <Input
              id="judge-search-input"
              data-testid="judge-search-input"
              placeholder="e.g., Justice D.Y. Chandrachud, Rohinton Nariman..."
              value={judgeSearch}
              onChange={(e) => {
                const next = e.target.value;
                setJudgeSearch(next);
                setUrlParams({ judge: next });
              }}
              className="mt-1"
            />
          </div>

          {judgesQuery.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : judgesQuery.isError ? (
            <QueryErrorState
              title="Could not load judge context analytics"
              error={judgesQuery.error}
              onRetry={() => judgesQuery.refetch()}
            />
          ) : judgesQuery.data && judgesQuery.data.judges.length === 0 ? (
            <EmptyState
              icon={Gavel}
              title="No judge decision profiles matched"
              description="Ingest or extract editorial metadata on judgments in your corpus to populate authoring, dissenting, and doctrinal quote analytics."
            />
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2" data-testid="judges-analytics-list">
              {judgesQuery.data?.judges.map((j) => (
                <li key={`${j.judge_name}-${j.court_name}`} className="min-w-0">
                  <Card data-testid={`judge-card-${j.judge_name}`}>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="text-base">{j.judge_name}</CardTitle>
                        <Badge tone="brand">{j.court_name}</Badge>
                      </div>
                      <CardDescription>
                        {j.total_decisions} decisions · Authored {j.authored_count} · Concurred{" "}
                        {j.concurring_count} · Dissented {j.dissenting_count} (
                        {pct(j.dissent_rate)})
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="success">Grant / allow rate: {pct(j.grant_rate)}</Badge>
                        <Badge tone="neutral">
                          Wilson 95% CI: [{pct(j.wilson_ci_lower)} – {pct(j.wilson_ci_upper)}]
                        </Badge>
                      </div>

                      {j.top_cited_authorities.length > 0 ? (
                        <div>
                          <div className="text-xs font-semibold text-[var(--color-mute)]">
                            Frequently cited authorities
                          </div>
                          <ul className="mt-1 flex flex-wrap gap-1.5">
                            {j.top_cited_authorities.map((auth) => (
                              <li key={auth.citation_text}>
                                <Badge tone="neutral">
                                  {auth.citation_text} ({auth.cite_count}x)
                                </Badge>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      {j.doctrinal_quotes.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center gap-1 text-xs font-semibold text-[var(--color-mute)]">
                            <Quote className="h-3.5 w-3.5" aria-hidden />
                            Verbatim doctrinal quotes
                          </div>
                          {j.doctrinal_quotes.map((q, qIdx) => (
                            <blockquote
                              key={`${q.authority_document_id}-${qIdx}`}
                              className="rounded-md border-l border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 text-xs text-[var(--color-ink)]"
                            >
                              <p>&ldquo;{q.quote_text}&rdquo;</p>
                              <footer className="mt-1 text-[var(--color-mute)]">
                                {q.case_title} ·{" "}
                                <span className="tabular-nums">{q.pinpoint_label}</span> ·{""}
                                {enumLabel(q.doctrine_tag)}
                              </footer>
                            </blockquote>
                          ))}
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        {/* Tab 3: Counsel & Law Firm Analytics */}
        <TabsContent value="counsel" className="flex min-w-0 flex-col gap-4">
          <div className="max-w-md">
            <Label htmlFor="counsel-search-input">
              Search Senior Advocate, counsel, or law firm
            </Label>
            <Input
              id="counsel-search-input"
              data-testid="counsel-search-input"
              placeholder="e.g., Harish Salve, Cyril Amarchand Mangaldas, Khaitan..."
              value={counselSearch}
              onChange={(e) => setCounselSearch(e.target.value)}
              className="mt-1"
            />
          </div>

          {counselQuery.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : counselQuery.isError ? (
            <QueryErrorState
              title="Could not load counsel and law firm analytics"
              error={counselQuery.error}
              onRetry={() => counselQuery.refetch()}
            />
          ) : counselQuery.data && counselQuery.data.counsel_entities.length === 0 ? (
            <EmptyState
              icon={Briefcase}
              title="No counsel appearance profiles matched"
              description="Counsel and law firm profiles are automatically aggregated from judgment appearance blocks and editorial metadata."
            />
          ) : (
            <ul className="grid gap-4 md:grid-cols-2" data-testid="counsel-analytics-list">
              {counselQuery.data?.counsel_entities.map((c) => (
                <li key={c.entity_key} className="min-w-0">
                  <Card data-testid={`counsel-card-${c.entity_key}`}>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="text-base">{c.display_name}</CardTitle>
                        <Badge tone="brand">
                          {codeLabel(c.designation, COUNSEL_DESIGNATION_LABELS)}
                        </Badge>
                      </div>
                      <CardDescription>
                        {c.total_appearances} recorded appearances · Petitioner side{" "}
                        {pct(c.petitioner_share)} ({c.petitioner_appearances}) · Respondent side{" "}
                        {pct(c.respondent_share)} ({c.respondent_appearances})
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="success">Prevailing rate: {pct(c.grant_rate)}</Badge>
                        <Badge tone="neutral">
                          Wilson 95% CI: [{pct(c.wilson_ci_lower)} – {pct(c.wilson_ci_upper)}]
                        </Badge>
                      </div>
                      {c.bench_familiarity.length > 0 ? (
                        <div className="text-xs text-[var(--color-mute)]">
                          <strong>Bench familiarity:</strong>{" "}
                          {c.bench_familiarity
                            .map((b) => `${b.judge_name} (${b.appearances})`)
                            .join(", ")}
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>

      {/* 10-Tribunal Coverage & Deterministic Order Parser Drawer/Dialog */}
      <Dialog open={tribunalDrawerOpen} onOpenChange={setTribunalDrawerOpen}>
        <DialogContent
          className="max-w-3xl"
          data-testid="tribunal-explorer-drawer"
        >
          <DialogHeader>
            <DialogTitle>10-tribunal coverage registry &amp; order parser</DialogTitle>
            <DialogDescription>
              Full adjudicatory coverage across NCLT, NCLAT, ITAT, SAT, APTEL, CESTAT, NGT, CAT,
              CCI, and NCDRC with deterministic coram, docket, statutory provision, and operative
              disposition parsing.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            {tribunalsQuery.data ? (
              <div className="grid gap-2 sm:grid-cols-2" data-testid="tribunal-registry-grid">
                {tribunalsQuery.data.tribunals.map((tr) => (
                  <div
                    key={tr.code}
                    className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--color-ink)]">
                        {tr.code} — {tr.full_name}
                      </span>
                    </div>
                    <div className="mt-1 text-[var(--color-mute)]">
                      {tr.member_composition} · {tr.benches.length} benches · Appeal:{" "}
                      {tr.appellate_forum}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex flex-col gap-2 border-t border-[var(--color-line)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="tribunal-order-textarea">
                  Tribunal order / judgment parser
                </Label>
                <select
                  aria-label="Tribunal hint"
                  value={tribunalHint}
                  onChange={(e) => setTribunalHint(e.target.value)}
                  className="h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                >
                  <option value="">Auto-detect tribunal</option>
                  {(tribunalsQuery.data?.tribunals ?? []).map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.code}
                    </option>
                  ))}
                </select>
              </div>
              <Textarea
                id="tribunal-order-textarea"
                data-testid="tribunal-order-textarea"
                rows={6}
                value={orderText}
                onChange={(e) => setOrderText(e.target.value)}
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  data-testid="parse-tribunal-order-btn"
                  disabled={parseOrderMutation.isPending || orderText.trim().length < 10}
                  onClick={() => parseOrderMutation.mutate()}
                >
                  <Sparkles className="mr-1.5 h-4 w-4" aria-hidden />
                  {parseOrderMutation.isPending ? "Parsing..." : "Parse tribunal order"}
                </Button>
              </div>

              {parseOrderMutation.data ? (
                <div
                  className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs"
                  data-testid="parsed-tribunal-order-result"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="brand">{parseOrderMutation.data.tribunal_code}</Badge>
                    <Badge tone="neutral">
                      {parseOrderMutation.data.bench_location ?? "Principal Bench"}
                    </Badge>
                    {parseOrderMutation.data.docket_number ? (
                      <Badge tone="neutral">{parseOrderMutation.data.docket_number}</Badge>
                    ) : null}
                    <Badge tone="success">
                      {codeLabel(
                        parseOrderMutation.data.disposition_code,
                        DISPOSITION_CODE_LABELS,
                      )}
                    </Badge>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <div>
                      <strong>Judicial members:</strong>{" "}
                      {parseOrderMutation.data.coram_judicial_members.join("; ") || "—"}
                    </div>
                    <div>
                      <strong>Technical / expert members:</strong>{" "}
                      {parseOrderMutation.data.coram_technical_members.join("; ") || "—"}
                    </div>
                  </div>
                  <div className="mt-1.5">
                    <strong>Provisions cited:</strong>{" "}
                    {parseOrderMutation.data.statutory_provisions.join(", ") || "—"}
                  </div>
                  <p className="mt-1.5 text-[var(--color-mute)]">
                    {parseOrderMutation.data.operative_summary}
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
