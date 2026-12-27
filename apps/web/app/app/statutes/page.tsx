"use client";

/**
 * MOD-TS-017 Slice S2 (2026-04-25). Bare-acts browser index.
 *
 * Lists every Act in the catalog as a tile with section count +
 * source-URL link. Click a tile to drill into the section list.
 *
 * v1 surfaces 7 central acts seeded by `caseops-seed-statutes`
 * Cloud Run Job. State acts + amendment history are explicitly
 * out of v1 (see docs/PRD_STATUTE_MODEL_2026-04-25.md §2).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  ExternalLink,
  History,
  Play,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { ResearchViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { apiErrorMessage } from "@/lib/api/config";
import {
  CROSSWALK_VERIFICATION_STATUS_LABELS,
  STATUTE_LEGAL_STATUS_LABELS,
  fetchStatuteCrosswalk,
  type CrosswalkCodePairFilter,
  type HydratedCrosswalkProvision,
  type StatuteCrosswalkEntry,
} from "@/lib/api/endpoints-brief-and-crosswalk";
import {
  createLegalUpdateWatchlist,
  fetchLegalUpdateDigestPreview,
  listLegalUpdateWatchlists,
  listLegalUpdates,
  listLegalUpdateSourceRecords,
  listStatutes,
  runLegalUpdateSourceSync,
  runLegalUpdateWatchlist,
  updateLegalUpdate,
  updateLegalUpdateWatchlist,
  type LegalUpdateRecord,
  type LegalUpdateRunResponse,
  type LegalUpdateSourceRecord,
  type LegalUpdateSourceRunRecord,
  type LegalUpdateWatchlistRecord,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";
import { officialSourceLabel } from "@/lib/official-source-label";
import { codeLabel, enumLabel } from "@/lib/display-labels";
import { formatLegalDate } from "@/lib/dates";
import { internalAppHref } from "@/lib/safe-href";
import { useDebouncedValue, useUrlQueryParams } from "@/lib/use-url-query-state";

function parseCrosswalkPair(value: string): CrosswalkCodePairFilter {
  return value === "ipc_bns" || value === "crpc_bnss" || value === "iea_bsa"
    ? value
    : "all";
}

export default function StatutesIndexPage() {
  const [urlParams, setUrlParams] = useUrlQueryParams({
    tab: "catalog",
    q: "",
    status: "",
    pair: "all",
  });
  const [activeView, setActiveView] = useState<"catalog" | "crosswalk">(
    urlParams.tab === "crosswalk" ? "crosswalk" : "catalog",
  );
  const [catalogSearch, setCatalogSearch] = useState(urlParams.q);
  const [catalogStatusFilter, setCatalogStatusFilter] = useState(
    urlParams.status,
  );
  useEffect(() => {
    setActiveView(urlParams.tab === "crosswalk" ? "crosswalk" : "catalog");
  }, [urlParams.tab]);
  useEffect(() => {
    setCatalogSearch(urlParams.q);
  }, [urlParams.q]);
  useEffect(() => {
    setCatalogStatusFilter(urlParams.status);
  }, [urlParams.status]);

  const debouncedCatalogSearch = useDebouncedValue(
    catalogSearch.trim().toLowerCase(),
    250,
  );

  const query = useQuery({
    queryKey: ["statutes", "list"],
    queryFn: listStatutes,
    staleTime: 30 * 60_000,
  });

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <QueryErrorState
        title="Could not load statutes"
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  }
  const data = query.data;
  if (!data) return null;

  const normalizedCatalogStatus =
    catalogStatusFilter === "enacted" || catalogStatusFilter === "repealed"
      ? catalogStatusFilter
      : "";
  const filteredStatutes = data.statutes.filter((s) => {
    if (normalizedCatalogStatus) {
      const legalStatus = s.legal_status ?? "enacted";
      if (legalStatus !== normalizedCatalogStatus) return false;
    }
    if (!debouncedCatalogSearch) return true;
    return `${s.short_name} ${s.long_name} ${s.enacted_year ?? ""} ${s.id}`
      .toLowerCase()
      .includes(debouncedCatalogSearch);
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Statutes"
        description={
          `Indian central Acts with structured section catalogs. ` +
          `${data.statutes.length} acts · ${data.total_section_count} ` +
          `independently verified sections available from ` +
          `${data.total_catalog_section_count ?? data.total_section_count} catalogued. ` +
          `Unreviewed, quarantined, editorial, and AI material is excluded from statutory text.`
        }
      />
      <ResearchViews current="statutes" />

      <Tabs
        value={activeView}
        onValueChange={(next) => {
          const nextView = next === "crosswalk" ? "crosswalk" : "catalog";
          setActiveView(nextView);
          setUrlParams({ tab: nextView });
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="Statutes views" className="flex-wrap">
            <TabsTrigger value="catalog" data-testid="statutes-tab-catalog">
              Bare Acts catalog
            </TabsTrigger>
            <TabsTrigger value="crosswalk" data-testid="statutes-tab-crosswalk">
              Old ↔ New Code Crosswalk
              <span className="hidden sm:inline">
                {" "}
                (IPC/BNS · CrPC/BNSS · IEA/BSA)
              </span>
            </TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              href="/app/statutes/point-in-time"
              variant="outline"
              size="sm"
              data-testid="statutes-point-in-time-link"
            >
              <History className="h-4 w-4" aria-hidden />
              Point-in-time &amp; circulars
            </Button>
            {activeView === "catalog" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="statutes-jump-legal-updates"
                onClick={() => {
                  const target = document.getElementById("statutes-legal-updates");
                  if (!target) return;
                  target.scrollIntoView?.({ behavior: "smooth", block: "start" });
                  target.focus({ preventScroll: true });
                }}
              >
                <Bell className="h-4 w-4" aria-hidden />
                Legal updates
              </Button>
            ) : null}
          </div>
        </div>

        <TabsContent value="catalog" className="flex flex-col gap-6">
          {data.statutes.length === 0 ? (
            <EmptyState
              icon={BookOpenCheck}
              title="No statutes seeded yet"
              description="Run the caseops-seed-statutes Cloud Run Job to load the v1 central-acts catalog."
            />
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-md">
                  <Search
                    className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--color-mute)]"
                    aria-hidden
                  />
                  <Input
                    aria-label="Filter Bare Acts"
                    data-testid="statutes-catalog-search"
                    className="pl-9"
                    placeholder="Filter Acts by short name, title, or year…"
                    value={catalogSearch}
                    onChange={(event) => {
                      const next = event.target.value;
                      setCatalogSearch(next);
                      setUrlParams({ q: next });
                    }}
                  />
                </div>
                <div
                  className="flex flex-wrap items-center gap-2"
                  role="group"
                  aria-label="Filter Bare Acts by status"
                  data-testid="statutes-status-filter"
                >
                  {(
                    [
                      ["", "All Acts"],
                      ["enacted", "In force"],
                      ["repealed", "Repealed"],
                    ] as const
                  ).map(([val, label]) => {
                    const selected = normalizedCatalogStatus === val;
                    return (
                      <Button
                        key={val || "all"}
                        type="button"
                        size="sm"
                        variant={selected ? "selected" : "outline"}
                        aria-pressed={selected}
                        data-testid={`statutes-status-${val || "all"}`}
                        onClick={() => {
                          setCatalogStatusFilter(val);
                          setUrlParams({ status: val });
                        }}
                      >
                        {label}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {filteredStatutes.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="No matching Acts"
                  description="Clear the search filter to browse all catalogued Bare Acts."
                />
              ) : (
                <ul
                  className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
                  data-testid="statutes-grid"
                >
                  {filteredStatutes.map((s) => (
                    <li key={s.id}>
                      <Card data-testid={`statute-tile-${s.id}`}>
                        <CardHeader>
                          <CardTitle className="flex flex-wrap items-baseline justify-between gap-2 text-base">
                            <span className="flex min-w-0 items-baseline gap-2">
                              <Link
                                href={`/app/statutes/${encodeURIComponent(s.id)}`}
                                className="hover:text-[var(--color-brand-600)] hover:underline"
                              >
                                {s.short_name}
                              </Link>
                              {s.legal_status === "repealed" ? (
                                <span data-testid={`statute-tile-repealed-${s.id}`}>
                                  <Badge tone="neutral">Repealed</Badge>
                                </span>
                              ) : null}
                            </span>
                            <span className="text-xs tabular-nums text-[var(--color-mute)]">
                              {s.section_count} verified / {s.catalog_section_count ?? s.section_count} catalogued
                            </span>
                          </CardTitle>
                          <CardDescription>
                            {s.long_name}
                            {s.enacted_year ? ` · enacted ${s.enacted_year}` : null}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="flex items-center justify-between text-xs text-[var(--color-mute)]">
                          <Link
                            href={`/app/statutes/${encodeURIComponent(s.id)}`}
                            className="font-medium text-[var(--color-brand-600)] hover:underline"
                          >
                            Browse sections →
                          </Link>
                          {s.source_url ? (
                            <ExternalSourceLink
                              href={s.source_url}
                              fallback="Act source"
                              aria-label={`Open ${s.short_name} on ${officialSourceLabel(s.source_url)} (new tab)`}
                              className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                              data-testid={`statute-tile-source-${s.id}`}
                            >
                              {officialSourceLabel(s.source_url)}
                              <ExternalLink className="h-3 w-3" aria-hidden />
                            </ExternalSourceLink>
                          ) : null}
                        </CardContent>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <LegalUpdatesPanel />
        </TabsContent>

        <TabsContent value="crosswalk">
          <StatuteCrosswalkExplorer
            active={activeView === "crosswalk"}
            urlQuery={urlParams.q}
            urlPair={parseCrosswalkPair(urlParams.pair)}
            onParamsChange={(patch) => setUrlParams(patch)}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function LegalUpdatesPanel() {
  const queryClient = useQueryClient();
  const canRunSourceSync = useCapability("notifications:manage");
  const [name, setName] = useState("");
  const [terms, setTerms] = useState("");
  const [lastRun, setLastRun] = useState<LegalUpdateRunResponse | null>(null);
  // Aishwarya 2026-12-03 sweep: archiving a watchlist asks first.
  const [archivingWatchlist, setArchivingWatchlist] = useState<LegalUpdateWatchlistRecord | null>(null);
  const [lastSourceRun, setLastSourceRun] =
    useState<LegalUpdateSourceRunRecord | null>(null);

  const watchlists = useQuery({
    queryKey: ["statutes", "legal-updates", "watchlists"],
    queryFn: listLegalUpdateWatchlists,
    staleTime: 60_000,
  });
  const updates = useQuery({
    queryKey: ["statutes", "legal-updates", "records"],
    queryFn: () => listLegalUpdates({ limit: 8 }),
    staleTime: 30_000,
  });
  const digest = useQuery({
    queryKey: ["statutes", "legal-updates", "digest"],
    queryFn: () => fetchLegalUpdateDigestPreview(5),
    staleTime: 30_000,
  });
  const sourceRecords = useQuery({
    queryKey: ["statutes", "legal-updates", "source-records"],
    queryFn: () => listLegalUpdateSourceRecords({ limit: 6 }),
    staleTime: 60_000,
  });

  const createMutation = useMutation({
    mutationFn: createLegalUpdateWatchlist,
    onSuccess: () => {
      setName("");
      setTerms("");
      queryClient.invalidateQueries({ queryKey: ["statutes", "legal-updates"] });
    },
  });
  const runMutation = useMutation({
    mutationFn: runLegalUpdateWatchlist,
    onSuccess: (response) => {
      setLastRun(response);
      queryClient.invalidateQueries({ queryKey: ["statutes", "legal-updates"] });
    },
  });
  const archiveMutation = useMutation({
    mutationFn: (watchlistId: string) =>
      updateLegalUpdateWatchlist(watchlistId, { is_archived: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["statutes", "legal-updates"] });
    },
  });
  const updateMutation = useMutation({
    mutationFn: ({ updateId, action }: { updateId: string; action: "read" | "dismiss" }) =>
      updateLegalUpdate(updateId, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["statutes", "legal-updates"] });
    },
  });
  const sourceSyncMutation = useMutation({
    mutationFn: runLegalUpdateSourceSync,
    onSuccess: (response) => {
      setLastSourceRun(response);
      queryClient.invalidateQueries({ queryKey: ["statutes", "legal-updates"] });
    },
  });

  // The API accepts at most 8 terms; extra terms are refused, never dropped.
  const termList = terms
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const termsError = termList.length > 8
    ? `Enter at most 8 terms, separated by commas; ${termList.length} were entered.`
    : null;
  const canCreate = name.trim().length > 0 && termList.length > 0 && !termsError;

  return (
    <Card
      id="statutes-legal-updates"
      tabIndex={-1}
      className="scroll-mt-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:rounded-[var(--radius-md)]"
      data-testid="legal-update-center"
    >
      <CardHeader>
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bell className="h-4 w-4" aria-hidden />
              Legal updates
            </CardTitle>
            <CardDescription>
              Source-backed statutory monitoring with durable in-app delivery. External channels remain disabled.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone="brand">PRS source</Badge>
            <Badge tone="neutral">In-app only</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canCreate || createMutation.isPending) return;
            createMutation.mutate({
              name: name.trim(),
              statute_terms: termList,
              update_types: [
                "act",
                "amendment",
                "ordinance",
                "notification",
                "repeal",
                "regulation",
                "circular",
                "order",
                "practice_direction",
              ],
            });
          }}
        >
          <Input
            aria-label="Watchlist name"
            data-testid="legal-update-name"
            placeholder="Watchlist name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <Input
              aria-label="Statute or section terms"
              data-testid="legal-update-terms"
              placeholder="Act or section terms"
              value={terms}
              aria-invalid={termsError ? true : undefined}
              aria-describedby={termsError ? "legal-update-terms-error" : undefined}
              onChange={(event) => setTerms(event.target.value)}
            />
            {termsError ? (
              <p id="legal-update-terms-error" role="alert" className="text-xs text-[var(--color-danger-500)]">
                {termsError}
              </p>
            ) : null}
          </div>
          <Button
            type="submit"
            variant="secondary"
            disabled={!canCreate || createMutation.isPending}
            data-testid="legal-update-create"
          >
            Create
          </Button>
        </form>

        {createMutation.isError ? (
          <p
            className="text-sm text-[var(--color-danger)]"
            data-testid="legal-update-create-error"
          >
            {apiErrorMessage(
              createMutation.error,
              "Could not create the watchlist. Enter a name and at least one term, then try again.",
            )}
          </p>
        ) : null}
        {runMutation.isError ? (
          <p
            className="text-sm text-[var(--color-danger)]"
            data-testid="legal-update-run-error"
          >
            {apiErrorMessage(runMutation.error, "Could not run the watchlist. Try again.")}
          </p>
        ) : null}
        {sourceSyncMutation.isError ? (
          <p
            className="text-sm text-[var(--color-danger)]"
            data-testid="legal-update-source-sync-error"
          >
            {apiErrorMessage(
              sourceSyncMutation.error,
              "Source sync could not be completed. Try again.",
            )}
          </p>
        ) : null}

        <div className="space-y-2">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Latest legal updates
              </h2>
              <p className="text-xs text-[var(--color-mute)]">
                Source-backed summaries for lawyer review. Delivery: In-app only.
              </p>
            </div>
            {canRunSourceSync ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  sourceSyncMutation.mutate({
                    sourceKey: "prs_acts_parliament",
                    limit: 50,
                  })
                }
                disabled={sourceSyncMutation.isPending}
                data-testid="legal-update-source-sync"
                title="Run source sync"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                Run source sync
              </Button>
            ) : null}
          </div>
          {sourceRecords.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : sourceRecords.data?.records.length ? (
            <div
              className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]"
              data-testid="legal-update-source-records"
            >
              {sourceRecords.data.records.map((record) => (
                <SourceRecordRow key={record.id} record={record} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--color-mute)]">
              No source-backed legal updates synced yet.
            </p>
          )}
          {lastSourceRun ? (
            <p
              className="text-xs text-[var(--color-mute)]"
              data-testid="legal-update-source-run-summary"
            >
              Source sync {enumLabel(lastSourceRun.status)}: fetched {lastSourceRun.fetched_count}; created {lastSourceRun.created_count}; changed {lastSourceRun.changed_count}.
            </p>
          ) : null}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Watchlists
            </h2>
            {watchlists.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : watchlists.data?.watchlists.length ? (
              <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]">
                {watchlists.data.watchlists.map((watchlist) => (
                  <WatchlistRow
                    key={watchlist.id}
                    watchlist={watchlist}
                    onRun={() =>
                      runMutation.mutate({
                        watchlistId: watchlist.id,
                        previewOnly: false,
                        limit: 20,
                      })
                    }
                    onArchive={() => setArchivingWatchlist(watchlist)}
                    busy={runMutation.isPending || archiveMutation.isPending}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-[var(--color-mute)]">
                No watchlists configured.
              </p>
            )}
            {archivingWatchlist ? (
              <ConfirmDialog
                open
                onOpenChange={(open) => {
                  if (!open) setArchivingWatchlist(null);
                }}
                title={`Archive the watchlist "${archivingWatchlist.name}"?`}
                description="It stops looking for new legal updates and cannot be run again. Updates it already found stay in the feed. Archived watchlists cannot be restored here."
                confirmLabel="Archive watchlist"
                pendingLabel="Archiving…"
                onConfirm={() => archiveMutation.mutateAsync(archivingWatchlist.id)}
                errorFallback="Could not archive the watchlist."
                testId="statute-watchlist-archive-dialog"
              />
            ) : null}
            {lastRun ? (
              <p
                className="text-xs text-[var(--color-mute)]"
                data-testid="legal-update-run-summary"
              >
                Last run matched {lastRun.matched_count}; created {lastRun.created_count} in-app records.
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                In-app records
              </h2>
              {digest.data ? (
                <span className="text-xs text-[var(--color-mute)]">
                  {digest.data.unread_count} unread
                </span>
              ) : null}
            </div>
            {updates.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : updates.data?.updates.length ? (
              <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]">
                {updates.data.updates.map((update) => (
                  <UpdateRow
                    key={update.id}
                    update={update}
                    onRead={() =>
                      updateMutation.mutate({ updateId: update.id, action: "read" })
                    }
                    onDismiss={() =>
                      updateMutation.mutate({ updateId: update.id, action: "dismiss" })
                    }
                    busy={updateMutation.isPending}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-[var(--color-mute)]">
                No in-app legal updates yet.
              </p>
            )}
            {digest.data ? (
              <p
                className="text-xs text-[var(--color-mute)]"
                data-testid="legal-update-digest-note"
              >
                {digest.data.delivery_note}
              </p>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function SourceRecordRow({ record }: { record: LegalUpdateSourceRecord }) {
  return (
    <div className="space-y-2 p-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-[var(--color-ink)]">
            {record.title}
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge tone="brand">{enumLabel(record.update_type)}</Badge>
            <Badge tone="neutral">{record.source_category ?? record.source_key}</Badge>
            <Badge tone="neutral">{enumLabel(record.provenance_status)}</Badge>
            <Badge tone="neutral">In-app only</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {record.statute_id ? (
            <Link
              href={`/app/statutes/${record.statute_id}`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2 py-1 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
            >
              Amendment history
            </Link>
          ) : null}
          <ExternalSourceLink
            href={record.source_url}
            fallback="Source"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2 py-1 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
          >
            Source
            <ExternalLink className="h-3 w-3" aria-hidden />
          </ExternalSourceLink>
        </div>
      </div>
      {record.summary ? (
        <div className="space-y-1 text-xs">
          <p className="font-medium text-[var(--color-ink)]">
            {record.summary.review_framing}
          </p>
          <p className="text-[var(--color-ink-2)]">
            {record.summary.plain_english_summary}
          </p>
          <p className="text-[var(--color-mute)]">
            Practical impact: {record.summary.practical_legal_impact}
          </p>
          <p className="text-[var(--color-mute)]">
            Confidence: {record.summary.confidence}
          </p>
        </div>
      ) : (
        <p className="text-xs text-[var(--color-mute)]">
          Summary {enumLabel(record.summary_status)}; open the source record for review.
        </p>
      )}
    </div>
  );
}

function WatchlistRow({
  watchlist,
  onRun,
  onArchive,
  busy,
}: {
  watchlist: LegalUpdateWatchlistRecord;
  onRun: () => void;
  onArchive: () => void;
  busy: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 p-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-[var(--color-ink)]">
          {watchlist.name}
        </p>
        <p className="text-xs text-[var(--color-mute)]">
          {watchlist.statute_terms.length
            ? watchlist.statute_terms.join(", ")
            : "Bounded filters"}{" "}
          / {watchlist.update_types.join(", ")}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRun}
          disabled={busy || watchlist.is_archived}
          data-testid={`legal-update-run-${watchlist.id}`}
          title="Run watchlist"
        >
          <Play className="h-4 w-4" aria-hidden />
          Run
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onArchive}
          disabled={busy || watchlist.is_archived}
          title="Archive watchlist"
        >
          Archive
        </Button>
      </div>
    </div>
  );
}

function UpdateRow({
  update,
  onRead,
  onDismiss,
  busy,
}: {
  update: LegalUpdateRecord;
  onRead: () => void;
  onDismiss: () => void;
  busy: boolean;
}) {
  return (
    <div className="space-y-2 p-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-[var(--color-ink)]">
            {update.title}
          </p>
          <p className="text-xs text-[var(--color-mute)]">
            {enumLabel(update.update_type)} / {update.statute_name ?? update.source_key}
            {update.section_number ? ` / ${update.section_number}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {update.statute_id ? (
            <Link
              href={`/app/statutes/${update.statute_id}`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2 py-1 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
            >
              Act
            </Link>
          ) : null}
          {update.source_url ? (
            <ExternalSourceLink
              href={update.source_url}
              fallback="Source"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2 py-1 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
            >
              Source
              <ExternalLink className="h-3 w-3" aria-hidden />
            </ExternalSourceLink>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRead}
            disabled={busy || update.is_read}
            title="Mark read"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            Read
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            disabled={busy || Boolean(update.dismissed_at)}
            title="Dismiss"
          >
            <XCircle className="h-4 w-4" aria-hidden />
            Dismiss
          </Button>
        </div>
      </div>
      <p className="text-xs text-[var(--color-ink-2)]">
        {update.relevance_explanation}
      </p>
      {update.snippet ? (
        <p className="text-xs text-[var(--color-mute)]">{update.snippet}</p>
      ) : null}
      {update.summary ? (
        <p className="text-xs text-[var(--color-ink-2)]">
          {update.summary.review_framing}: {update.summary.plain_english_summary}
        </p>
      ) : null}
      <p className="text-xs text-[var(--color-mute)]">
        {update.source_category} / {enumLabel(update.provenance_status)}
      </p>
    </div>
  );
}

const CROSSWALK_FILTER_OPTIONS: Array<{
  value: CrosswalkCodePairFilter;
  label: string;
}> = [
  { value: "all", label: "All criminal codes" },
  { value: "ipc_bns", label: "IPC ↔ BNS" },
  { value: "crpc_bnss", label: "CrPC ↔ BNSS" },
  { value: "iea_bsa", label: "IEA ↔ BSA" },
];

const CROSSWALK_PAGE_SIZE = 25;

function StatuteCrosswalkExplorer({
  active,
  urlQuery,
  urlPair,
  onParamsChange,
}: {
  active: boolean;
  urlQuery: string;
  urlPair: CrosswalkCodePairFilter;
  onParamsChange: (patch: { q?: string; pair?: string }) => void;
}) {
  const [codePair, setCodePair] = useState<CrosswalkCodePairFilter>(urlPair);
  const [searchInput, setSearchInput] = useState(urlQuery);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setCodePair(urlPair);
  }, [urlPair]);
  useEffect(() => {
    setSearchInput(urlQuery);
  }, [urlQuery]);

  const debouncedQuery = useDebouncedValue(searchInput.trim(), 250);
  useEffect(() => {
    setOffset(0);
  }, [debouncedQuery]);

  const crosswalkQuery = useQuery({
    queryKey: ["statutes", "crosswalk", codePair, debouncedQuery, offset],
    queryFn: ({ signal }) =>
      fetchStatuteCrosswalk({
        codePair,
        q: debouncedQuery || undefined,
        limit: CROSSWALK_PAGE_SIZE,
        offset,
        signal,
      }),
    enabled: active,
    staleTime: 5 * 60_000,
  });

  const data = crosswalkQuery.data;
  const canPrev = offset > 0;
  const canNext = Boolean(data && offset + data.entries.length < data.total);

  return (
    <Card data-testid="statute-crosswalk-explorer">
      <CardHeader>
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <ArrowLeftRight className="h-4 w-4" aria-hidden />
              Old ↔ New Criminal Code Crosswalk
            </CardTitle>
            <CardDescription>
              Bidirectional statutory mapping across IPC ↔ BNS, CrPC ↔ BNSS, and IEA ↔ BSA
              {data?.effective_date
                ? ` (effective ${formatLegalDate(data.effective_date)})`
                : " (effective 01-07-2024)"}
              , dynamically hydrated with official verified statutory text.
            </CardDescription>
          </div>
          {data ? (
            <Badge tone="brand">{data.total} mapped provisions</Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Filter crosswalk by criminal code transition"
          >
            {CROSSWALK_FILTER_OPTIONS.map((option) => (
              <Button
                key={option.value}
                type="button"
                size="sm"
                variant={codePair === option.value ? "selected" : "outline"}
                onClick={() => {
                  setCodePair(option.value);
                  setOffset(0);
                  onParamsChange({ pair: option.value });
                }}
                data-testid={`crosswalk-filter-${option.value}`}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <div className="relative w-full lg:max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--color-mute)]"
              aria-hidden
            />
            <Input
              aria-label="Search old or new section number or topic"
              data-testid="crosswalk-search-input"
              className="pl-9"
              placeholder="Search section or topic (e.g. 420, 318(4), 438, 65B, bail)..."
              value={searchInput}
              onChange={(event) => {
                const next = event.target.value;
                setSearchInput(next);
                onParamsChange({ q: next });
              }}
            />
          </div>
        </div>

        {crosswalkQuery.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : crosswalkQuery.isError ? (
          <QueryErrorState
            title="Could not load statutory crosswalk"
            error={crosswalkQuery.error}
            onRetry={() => crosswalkQuery.refetch()}
          />
        ) : !data || data.entries.length === 0 ? (
          <EmptyState
            icon={ArrowLeftRight}
            title="No matching crosswalk provisions"
            description="Try searching by old section number (e.g. 420, 438, 65B), new section number (e.g. 318(4), 482, 63), or offence/procedure topic."
          />
        ) : (
          <div className="space-y-4">
            <ul className="space-y-3" data-testid="crosswalk-results-list">
              {data.entries.map((entry) => (
                <li key={entry.id}>
                  <CrosswalkComparisonCard entry={entry} />
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] pt-3 text-xs text-[var(--color-mute)]">
              <span>
                Showing {offset + 1}–{offset + data.entries.length} of {data.total} mappings
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canPrev}
                  onClick={() => setOffset(Math.max(0, offset - CROSSWALK_PAGE_SIZE))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canNext}
                  onClick={() => setOffset(offset + CROSSWALK_PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CrosswalkComparisonCard({ entry }: { entry: StatuteCrosswalkEntry }) {
  return (
    <div
      className="rounded-md border border-[var(--color-line)] bg-white p-4 space-y-3"
      data-testid={`crosswalk-entry-${entry.id}`}
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums text-sm font-semibold text-[var(--color-ink)]">
              {entry.old_provision.statute_short_name} {entry.old_provision.canonical_section}
            </span>
            <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
            <span className="tabular-nums text-sm font-semibold text-[var(--color-brand-700)]">
              {entry.new_provision.statute_short_name} {entry.new_provision.canonical_section}
            </span>
          </div>
          <p className="text-sm font-medium text-[var(--color-ink)]">{entry.topic}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge
            tone={
              entry.change_category === "renumbered"
                ? "success"
                : entry.change_category === "substantively_reframed"
                  ? "warning"
                  : "brand"
            }
          >
            {entry.change_label}
          </Badge>
          {entry.word_diff ? (
            <Badge tone="neutral">{entry.word_diff.summary_text}</Badge>
          ) : null}
        </div>
      </div>

      <p className="text-xs text-[var(--color-ink-2)]">{entry.change_summary}</p>

      <div className="grid gap-3 lg:grid-cols-2">
        <CrosswalkProvisionColumn provision={entry.old_provision} />
        <CrosswalkProvisionColumn provision={entry.new_provision} />
      </div>
    </div>
  );
}

function CrosswalkProvisionColumn({
  provision,
}: {
  provision: HydratedCrosswalkProvision;
}) {
  const detailPath = provision.section_id
    ? internalAppHref(
        `/app/statutes/${encodeURIComponent(provision.statute_id)}/sections/${encodeURIComponent(
          provision.matched_db_section_number ?? provision.canonical_section,
        )}`,
      )
    : internalAppHref(`/app/statutes/${encodeURIComponent(provision.statute_id)}`);

  return (
    <div className="flex flex-col justify-between gap-2 rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] p-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="tabular-nums text-xs font-semibold text-[var(--color-ink)]">
            {provision.statute_short_name} · {provision.canonical_section}
          </span>
          <div className="flex flex-wrap gap-1">
            <Badge tone={provision.era === "old" ? "neutral" : "brand"}>
              {codeLabel(provision.legal_status, STATUTE_LEGAL_STATUS_LABELS)}
            </Badge>
            <Badge tone={provision.is_verified_text ? "success" : "warning"}>
              {codeLabel(
                provision.verification_status,
                CROSSWALK_VERIFICATION_STATUS_LABELS,
              )}
            </Badge>
          </div>
        </div>
        {provision.heading ? (
          <p className="text-xs font-medium text-[var(--color-ink)]">
            {provision.heading}
          </p>
        ) : null}
        {provision.hydrated_from_parent && provision.matched_db_section_number ? (
          <p className="text-xs text-[var(--color-mute)]">
            Hydrated from parent catalog row ({provision.matched_db_section_number}).
          </p>
        ) : null}
        {provision.section_text ? (
          <p className="max-h-44 overflow-y-auto whitespace-pre-line rounded border border-[var(--color-line)] bg-white p-2.5 text-xs text-[var(--color-ink-2)]">
            {provision.section_text}
          </p>
        ) : (
          <p className="text-xs italic text-[var(--color-mute)]">
            Verified statutory text not yet loaded for this provision in the local catalog.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        {detailPath ? (
          <Link
            href={detailPath}
            className="font-medium text-[var(--color-brand-600)] hover:underline"
          >
            {provision.section_id ? "Open section →" : "Open Act →"}
          </Link>
        ) : null}
        {provision.section_url ? (
          <ExternalSourceLink
            href={provision.section_url}
            fallback="India Code"
            className="inline-flex items-center gap-1 text-[var(--color-mute)] hover:text-[var(--color-ink)]"
          >
            Official source
            <ExternalLink className="h-3 w-3" aria-hidden />
          </ExternalSourceLink>
        ) : null}
      </div>
    </div>
  );
}
