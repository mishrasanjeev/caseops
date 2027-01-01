"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  FileDiff,
  GitBranch,
  History,
  Landmark,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { EmptyState } from "@/components/ui/EmptyState";
import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { ResearchViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import {
  CIRCULAR_KIND_LABELS,
  CIRCULAR_STATUS_LABELS,
  REGULATOR_LABELS,
  RESOLUTION_STATUS_LABELS,
  fetchCircularSupersessionChain,
  fetchStatutePointInTime,
  listRegulatoryCirculars,
} from "@/lib/api/research-intel";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { useDebouncedValue, useUrlQueryParams } from "@/lib/use-url-query-state";

const DEFAULT_STATUTE_OPTIONS = [
  {
    statute_id: "arbitration-1996",
    short_name: "Arbitration Act",
    long_name: "Arbitration and Conciliation Act, 1996",
  },
  {
    statute_id: "ibc-2016",
    short_name: "IBC",
    long_name: "Insolvency and Bankruptcy Code, 2016",
  },
  {
    statute_id: "companies-2013",
    short_name: "Companies Act",
    long_name: "Companies Act, 2013",
  },
  {
    statute_id: "cpc-1908",
    short_name: "CPC",
    long_name: "Code of Civil Procedure, 1908",
  },
  {
    statute_id: "it-act-2000",
    short_name: "IT Act",
    long_name: "Information Technology Act, 2000",
  },
];

const REGULATOR_TABS = ["ALL", "RBI", "SEBI", "MCA", "CBIC_GST", "IBBI"] as const;

export default function PointInTimeStatutesPage() {
  const defaultToday = todayLocalDateInput();
  const [urlParams, setUrlParams] = useUrlQueryParams({
    tab: "statutes",
    act: "arbitration-1996",
    section: "Section 11",
    date: defaultToday,
    q: "",
    regulator: "ALL",
    status: "ALL",
  });

  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<"statutes" | "circulars">(
    urlParams.tab === "circulars" ? "circulars" : "statutes",
  );
  const [selectedStatuteId, setSelectedStatuteId] = useState<string>(urlParams.act);
  const [selectedSection, setSelectedSection] = useState<string>(urlParams.section);
  const [asOfDate, setAsOfDate] = useState<string>(urlParams.date || defaultToday);
  const [compareToDate, setCompareToDate] = useState<string>("2016-06-01");

  const [selectedRegulator, setSelectedRegulator] = useState<string>(
    urlParams.regulator || "ALL",
  );
  const [circularStatusFilter, setCircularStatusFilter] = useState<string>(
    urlParams.status || "ALL",
  );
  const [circularSearch, setCircularSearch] = useState<string>(urlParams.q);
  const [selectedChainCircularId, setSelectedChainCircularId] = useState<string | null>(null);

  useEffect(() => {
    setActiveWorkspaceTab(urlParams.tab === "circulars" ? "circulars" : "statutes");
  }, [urlParams.tab]);
  useEffect(() => {
    setSelectedStatuteId(urlParams.act);
  }, [urlParams.act]);
  useEffect(() => {
    setSelectedSection(urlParams.section);
  }, [urlParams.section]);
  useEffect(() => {
    setAsOfDate(urlParams.date || defaultToday);
  }, [urlParams.date, defaultToday]);
  useEffect(() => {
    setCircularSearch(urlParams.q);
  }, [urlParams.q]);
  useEffect(() => {
    setSelectedRegulator(urlParams.regulator || "ALL");
  }, [urlParams.regulator]);
  useEffect(() => {
    setCircularStatusFilter(urlParams.status || "ALL");
  }, [urlParams.status]);

  const debouncedCircularSearch = useDebouncedValue(circularSearch.trim(), 250);

  const [knownStatutes, setKnownStatutes] = useState(DEFAULT_STATUTE_OPTIONS);

  const resolvedStatuteId = useMemo(
    () =>
      knownStatutes.find((s) => s.statute_id === selectedStatuteId)?.statute_id ??
      DEFAULT_STATUTE_OPTIONS[0].statute_id,
    [knownStatutes, selectedStatuteId],
  );

  const resolvedRegulator = useMemo(
    () => REGULATOR_TABS.find((r) => r === selectedRegulator) ?? "ALL",
    [selectedRegulator],
  );

  const pitQuery = useQuery({
    queryKey: [
      "research-intel",
      "point-in-time",
      resolvedStatuteId,
      selectedSection,
      asOfDate,
      compareToDate,
    ],
    queryFn: () =>
      fetchStatutePointInTime({
        statuteId: resolvedStatuteId,
        asOfDate,
        compareToDate: compareToDate || undefined,
        sectionNumber: selectedSection || undefined,
      }),
    enabled: activeWorkspaceTab === "statutes",
  });

  useEffect(() => {
    const available = pitQuery.data?.available_statutes;
    if (available && available.length > 0) {
      setKnownStatutes(available);
    }
  }, [pitQuery.data?.available_statutes]);

  const circularsQuery = useQuery({
    queryKey: [
      "research-intel",
      "circulars",
      resolvedRegulator,
      circularStatusFilter,
      debouncedCircularSearch,
    ],
    queryFn: () =>
      listRegulatoryCirculars({
        regulatorCode: resolvedRegulator === "ALL" ? undefined : resolvedRegulator,
        legalStatus: circularStatusFilter === "ALL" ? undefined : circularStatusFilter,
        query: debouncedCircularSearch || undefined,
      }),
    enabled: activeWorkspaceTab === "circulars",
  });

  const chainQuery = useQuery({
    queryKey: ["research-intel", "circular-chain", selectedChainCircularId],
    queryFn: () => fetchCircularSupersessionChain(selectedChainCircularId!),
    enabled: Boolean(selectedChainCircularId),
  });

  const statuteOptions = knownStatutes;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/app/statutes"
          className="inline-flex items-center gap-1.5 text-sm text-[var(--color-mute)] hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to Bare Acts catalog
        </Link>
      </div>

      <PageHeader
        title="Point-in-time & circulars"
        description="Inspect exact statutory text in force on any historical DD-MM-YYYY date, view word-level amendment redlines with Gazette provenance, and trace RBI, SEBI, MCA, CBIC/GST, and IBBI circular supersession chains."
      />
      <ResearchViews current="point-in-time" />

      <Tabs
        value={activeWorkspaceTab}
        onValueChange={(next) => {
          const nextTab = next === "circulars" ? "circulars" : "statutes";
          setActiveWorkspaceTab(nextTab);
          setUrlParams({ tab: nextTab });
        }}
      >
        <TabsList aria-label="Point-in-time and circulars views" className="flex-wrap">
          <TabsTrigger value="statutes" data-testid="pit-tab-statutes">
            <History className="mr-1.5 h-4 w-4" aria-hidden />
            Statutory time-travel &amp; redlines
          </TabsTrigger>
          <TabsTrigger value="circulars" data-testid="pit-tab-circulars">
            <Landmark className="mr-1.5 h-4 w-4" aria-hidden />
            Regulatory circulars &amp; supersession chains
          </TabsTrigger>
        </TabsList>

        <TabsContent value="statutes" className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Historical time-travel controls</CardTitle>
              <CardDescription>
                Choose an Act, provision, and target calendar date (DD-MM-YYYY) to reconstruct
                the exact text in force and compare word-level legislative amendments.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="pit-statute-select">Central Act</Label>
                <select
                  id="pit-statute-select"
                  data-testid="pit-statute-select"
                  value={selectedStatuteId}
                  onChange={(e) => {
                    const nextAct = e.target.value;
                    setSelectedStatuteId(nextAct);
                    setSelectedSection("");
                    setUrlParams({ act: nextAct, section: "" });
                  }}
                  className="flex h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)]"
                >
                  {statuteOptions.map((opt) => (
                    <option key={opt.statute_id} value={opt.statute_id}>
                      {opt.short_name} — {opt.long_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="pit-section-select">Section / order-rule</Label>
                <select
                  id="pit-section-select"
                  data-testid="pit-section-select"
                  value={pitQuery.data?.section_number ?? selectedSection}
                  onChange={(e) => {
                    const nextSec = e.target.value;
                    setSelectedSection(nextSec);
                    setUrlParams({ section: nextSec });
                  }}
                  className="flex h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)]"
                >
                  {(pitQuery.data?.available_sections ?? [selectedSection || "Section 11"]).map(
                    (sec) => (
                      <option key={sec} value={sec}>
                        {sec}
                      </option>
                    ),
                  )}
                </select>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="pit-as-of-date">In force on date (DD-MM-YYYY)</Label>
                <DateInput
                  id="pit-as-of-date"
                  data-testid="pit-as-of-date"
                  value={asOfDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setAsOfDate(nextDate);
                    if (nextDate) {
                      setUrlParams({ date: nextDate });
                    }
                  }}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="pit-compare-date">Compare against date (DD-MM-YYYY)</Label>
                <DateInput
                  id="pit-compare-date"
                  data-testid="pit-compare-date"
                  value={compareToDate}
                  onChange={(e) => setCompareToDate(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
                <span className="text-xs text-[var(--color-mute)]">Quick milestones:</span>
                {[
                  { label: "Pre-2015 era (01-01-2012)", iso: "2012-01-01" },
                  { label: "Post-2015 amendment (01-06-2016)", iso: "2016-06-01" },
                  { label: "Post-2019 amendment (15-01-2020)", iso: "2020-01-15" },
                  { label: "Current law", iso: todayLocalDateInput() },
                ].map((preset) => (
                  <Button
                    key={preset.label}
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-pressed={asOfDate === preset.iso}
                    onClick={() => {
                      setAsOfDate(preset.iso);
                      setUrlParams({ date: preset.iso });
                    }}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>

          {pitQuery.isPending ? (
            <div className="flex flex-col gap-4">
              <Skeleton className="h-44 w-full" />
              <Skeleton className="h-56 w-full" />
            </div>
          ) : pitQuery.isError ? (
            <QueryErrorState
              title="Could not load point-in-time statutory history"
              error={pitQuery.error}
              onRetry={() => pitQuery.refetch()}
            />
          ) : pitQuery.data ? (
            <div className="flex min-w-0 flex-col gap-6">
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="lg:col-span-2" data-testid="pit-active-version-card">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge
                        tone={
                          pitQuery.data.active_version?.is_current ? "success" : "brand"
                        }
                      >
                        {codeLabel(
                          pitQuery.data.resolution_status,
                          RESOLUTION_STATUS_LABELS,
                        )}
                      </Badge>
                      <span className="text-xs tabular-nums text-[var(--color-mute)]">
                        As of {formatLegalDate(pitQuery.data.as_of_date)}
                      </span>
                    </div>
                    <CardTitle className="text-lg">
                      {pitQuery.data.statute_long_name} — {pitQuery.data.section_number}
                    </CardTitle>
                    <CardDescription>
                      {pitQuery.data.active_version
                        ? pitQuery.data.active_version.version_label
                        : "Selected date precedes the earliest enacted version of this provision."}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-4">
                    {pitQuery.data.active_version ? (
                      <>
                        <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm leading-relaxed text-[var(--color-ink)]">
                          {pitQuery.data.active_version.section_text}
                        </div>
                        {pitQuery.data.active_version.change_summary ? (
                          <p className="text-xs text-[var(--color-mute)]">
                            <strong>Legislative effect:</strong>{" "}
                            {pitQuery.data.active_version.change_summary}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <EmptyState
                        icon={BookOpenCheck}
                        title="Provision not yet enacted on this date"
                        description="Select a later milestone from the amendment timeline below to view the text in force."
                      />
                    )}
                  </CardContent>
                </Card>

                <Card data-testid="pit-gazette-metadata-card">
                  <CardHeader>
                    <CardTitle className="text-base">Amending Act &amp; Gazette provenance</CardTitle>
                    <CardDescription>
                      Verified statutory commencement and Gazette notification metadata.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 text-sm">
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">Effective window</div>
                      <div className="font-medium text-[var(--color-ink)]">
                        {pitQuery.data.active_version
                          ? `${formatLegalDate(pitQuery.data.active_version.effective_from)} → ${
                              pitQuery.data.active_version.effective_to
                                ? formatLegalDate(pitQuery.data.active_version.effective_to)
                                : "Present (In force)"
                            }`
                          : "Not in force"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">Amending Act</div>
                      <div className="font-medium text-[var(--color-ink)]">
                        {pitQuery.data.active_version?.amending_act_title ?? "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[var(--color-mute)]">
                        Gazette notification reference
                      </div>
                      <div className="tabular-nums text-xs text-[var(--color-ink)]">
                        {pitQuery.data.active_version?.gazette_notification_ref ?? "—"}
                      </div>
                    </div>
                    {pitQuery.data.active_version?.source_url ? (
                      <div className="pt-1">
                        <ExternalSourceLink
                          href={pitQuery.data.active_version.source_url}
                          className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                        >
                          Open official India Code repository
                        </ExternalSourceLink>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </div>

              {pitQuery.data.redline ? (
                <Card data-testid="pit-redline-card">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <FileDiff className="h-4 w-4" aria-hidden />
                        Word-level amendment redline
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="success">
                          +{pitQuery.data.redline.added_word_count} words added
                        </Badge>
                        <Badge tone="warning">
                          -{pitQuery.data.redline.removed_word_count} words removed
                        </Badge>
                        <Badge tone="neutral">
                          {Math.round(pitQuery.data.redline.similarity_ratio * 100)}% lexical
                          overlap
                        </Badge>
                      </div>
                    </div>
                    <CardDescription>
                      {pitQuery.data.compared_version
                        ? `Comparing against ${pitQuery.data.compared_version.version_label} (effective ${formatLegalDate(pitQuery.data.compared_version.effective_from)})`
                        : "Word-level legislative diff"}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div
                      className="rounded-md border border-[var(--color-line)] bg-white p-4 text-sm leading-7 text-[var(--color-ink)]"
                      data-testid="pit-redline-tokens"
                    >
                      {pitQuery.data.redline.tokens.map((tok, idx) => {
                        if (tok.op === "added") {
                          return (
                            <ins
                              key={`add-${idx}`}
                              className="mx-0.5 rounded bg-[var(--color-success-50)] px-1 py-0.5 font-medium text-[var(--color-success-700)] no-underline ring-1 ring-[var(--color-success-300)]"
                            >
                              {tok.text}
                            </ins>
                          );
                        }
                        if (tok.op === "removed") {
                          return (
                            <del
                              key={`rem-${idx}`}
                              className="mx-0.5 rounded px-1 py-0.5 text-[var(--color-danger-700)] line-through ring-1 ring-[var(--color-danger-200)]"
                            >
                              {tok.text}
                            </del>
                          );
                        }
                        return (
                          <span key={`eq-${idx}`} className="mx-0.5">
                            {tok.text}
                          </span>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              ) : null}

              <Card data-testid="pit-timeline-card">
                <CardHeader>
                  <CardTitle className="text-base">
                    Complete amendment timeline ({pitQuery.data.timeline.length} versions)
                  </CardTitle>
                  <CardDescription>
                    Select any historical enactment to jump directly to its commencement date.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ol className="flex flex-col gap-3">
                    {pitQuery.data.timeline.map((ver) => {
                      const isSelected = pitQuery.data.active_version?.id === ver.id;
                      return (
                        <li
                          key={ver.id}
                          className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[var(--color-line)] p-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-sm text-[var(--color-ink)]">
                                {ver.version_label}
                              </span>
                              {ver.is_current ? (
                                <Badge tone="success">Current in-force text</Badge>
                              ) : (
                                <Badge tone="neutral">Historical edition</Badge>
                              )}
                              {isSelected ? <Badge tone="brand">Viewing</Badge> : null}
                            </div>
                            <p className="mt-1 text-xs text-[var(--color-mute)]">
                              Effective {formatLegalDate(ver.effective_from)}
                              {ver.effective_to
                                ? ` to ${formatLegalDate(ver.effective_to)}`
                                : " onwards"}
                              {ver.amending_act_title ? ` · ${ver.amending_act_title}` : ""}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            aria-pressed={isSelected}
                            variant={isSelected ? "primary" : "secondary"}
                            onClick={() => {
                              setAsOfDate(ver.effective_from);
                              setUrlParams({ date: ver.effective_from });
                            }}
                          >
                            Inspect {formatLegalDate(ver.effective_from)}
                          </Button>
                        </li>
                      );
                    })}
                  </ol>
                </CardContent>
              </Card>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent value="circulars" className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Regulatory circulars &amp; master directions explorer
              </CardTitle>
              <CardDescription>
                Search across RBI, SEBI, MCA, CBIC/GST, and IBBI circulars with full predecessor
                and successor supersession lineage.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Regulator filter"
              >
                {REGULATOR_TABS.map((reg) => (
                  <Button
                    key={reg}
                    type="button"
                    size="sm"
                    aria-pressed={selectedRegulator === reg}
                    variant={selectedRegulator === reg ? "primary" : "secondary"}
                    data-testid={`regulator-pill-${reg}`}
                    onClick={() => {
                      setSelectedRegulator(reg);
                      setUrlParams({ regulator: reg });
                    }}
                  >
                    {reg === "ALL" ? "All regulators" : codeLabel(reg, REGULATOR_LABELS)}
                  </Button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Label htmlFor="circular-search-input">Search circular number or topic</Label>
                  <div className="relative mt-1">
                    <Input
                      id="circular-search-input"
                      data-testid="circular-search-input"
                      placeholder="Search FEMA ODI, Digital Lending, Wilful Defaulters, LODR Reg 30, Rule 9B, Corporate Guarantee..."
                      value={circularSearch}
                      onChange={(e) => {
                        const next = e.target.value;
                        setCircularSearch(next);
                        setUrlParams({ q: next });
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="circular-status-select">Legal status</Label>
                  <select
                    id="circular-status-select"
                    data-testid="circular-status-select"
                    value={circularStatusFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setCircularStatusFilter(next);
                      setUrlParams({ status: next });
                    }}
                    className="block h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)]"
                  >
                    <option value="ALL">All statuses</option>
                    <option value="in_force">In force</option>
                    <option value="superseded">Superseded</option>
                  </select>
                </div>
              </div>
            </CardContent>
          </Card>

          {selectedChainCircularId && chainQuery.data ? (
            <Card data-testid="circular-supersession-chain-card">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <GitBranch className="h-4 w-4" aria-hidden />
                    Supersession lineage ({chainQuery.data.chain.length} linked instruments)
                  </CardTitle>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedChainCircularId(null)}
                  >
                    Close lineage
                  </Button>
                </div>
                <CardDescription>
                  {chainQuery.data.currently_in_force
                    ? `Currently operative instrument: ${chainQuery.data.currently_in_force.circular_number}`
                    : "Historical circular lineage"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ol className="flex flex-col gap-3">
                  {chainQuery.data.chain.map((node, index) => (
                    <li
                      key={node.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="tabular-nums text-xs font-semibold text-[var(--color-ink)]">
                            {index + 1}. {node.circular_number}
                          </span>
                          <Badge
                            tone={node.legal_status === "in_force" ? "success" : "warning"}
                          >
                            {codeLabel(node.legal_status, CIRCULAR_STATUS_LABELS)}
                          </Badge>
                          <span className="text-xs text-[var(--color-mute)]">
                            Issued {formatLegalDate(node.issue_date)}
                          </span>
                        </div>
                        <div className="mt-1 text-sm font-medium text-[var(--color-ink)]">
                          {node.title}
                        </div>
                      </div>
                      {index < chainQuery.data.chain.length - 1 ? (
                        <ArrowRight className="h-4 w-4 shrink-0 text-[var(--color-mute)]" />
                      ) : null}
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          ) : null}

          {circularsQuery.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : circularsQuery.isError ? (
            <QueryErrorState
              title="Could not load regulatory circulars"
              error={circularsQuery.error}
              onRetry={() => circularsQuery.refetch()}
            />
          ) : circularsQuery.data && circularsQuery.data.circulars.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No matching regulatory circulars"
              description="Broaden your regulator filter or search query to inspect Master Directions and Circulars."
            />
          ) : (
            <ul className="grid gap-4 md:grid-cols-2" data-testid="circulars-list">
              {circularsQuery.data?.circulars.map((circ) => (
                <li key={circ.id} className="min-w-0">
                  <Card data-testid={`circular-card-${circ.id}`}>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="brand">
                            {codeLabel(circ.regulator_code, REGULATOR_LABELS)}
                          </Badge>
                          <Badge tone="neutral">
                            {codeLabel(circ.document_kind, CIRCULAR_KIND_LABELS)}
                          </Badge>
                          <Badge
                            tone={circ.legal_status === "in_force" ? "success" : "warning"}
                          >
                            {codeLabel(circ.legal_status, CIRCULAR_STATUS_LABELS)}
                          </Badge>
                        </div>
                        <span className="tabular-nums text-xs text-[var(--color-mute)]">
                          {formatLegalDate(circ.issue_date)}
                        </span>
                      </div>
                      <CardTitle className="mt-1 text-base">{circ.title}</CardTitle>
                      <CardDescription className="tabular-nums text-xs">
                        {circ.circular_number}
                        {circ.superseded_by_ref
                          ? ` · Superseded by ${circ.superseded_by_ref}`
                          : ""}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 text-sm">
                      <p className="text-[var(--color-ink-2)]">{circ.summary}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <ExternalSourceLink
                          href={circ.source_url}
                          className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                        >
                          Official regulator source
                        </ExternalSourceLink>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          data-testid={`inspect-chain-${circ.id}`}
                          onClick={() => setSelectedChainCircularId(circ.id)}
                        >
                          <GitBranch className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                          Supersession chain
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
