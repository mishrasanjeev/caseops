"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookmarkPlus,
  CalendarClock,
  Check,
  Download,
  LayoutGrid,
  List,
  LoaderCircle,
  Network,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { IpPortfolioRenewalTracker, PortfolioDateEditor, PortfolioDateEditButton, PortfolioDateValue,
  type EditablePortfolioDates } from "@/components/ip/IpPortfolioDates";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CappedList } from "@/components/ui/CappedList";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { IconButton } from "@/components/ui/IconButton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createIpPortfolioExport,
  createIpPortfolioSavedView,
  deleteIpPortfolioSavedView,
  downloadIpPortfolioExport,
  fetchIpPortfolio,
  fetchIpPortfolioFamilies,
  listIpPortfolioExports,
  listIpPortfolioSavedViews,
  previewIpPortfolioExport,
  retryIpPortfolioExport,
  updateIpPortfolioSavedView,
  type IpPortfolioFilters,
  type IpPortfolioFamily,
  type IpPortfolioResponse,
  type IpPortfolioRow,
  type IpPortfolioSavedView,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { saveBlob } from "@/lib/download";
import { dateOrderError } from "@/lib/field-validation";
import { parseNiceClasses } from "@/lib/ip/nice-classes";
import { exportColumns, phaseLabel, portfolioStatus, recordStatusLabel, sourceStatusIsAhead } from "@/lib/ip/portfolio-status";
import { codeLabel } from "@/lib/display-labels";

const COLUMN_OPTIONS = [
  ["mark", "Mark"],
  ["representation", "Representation"],
  ["application_numbers", "Application no."],
  ["application_date", "Application Date"],
  ["renewal_due_date", "Renewal Due Date"],
  ["opposition_numbers", "Opposition no."],
  ["classes", "Classes"],
  ["goods_services", "Goods/services"],
  ["jurisdiction", "Jurisdiction"],
  ["office", "Office"],
  ["status", "Status"],
  ["phase", "Filing phase"],
  ["proprietors", "Proprietors"],
  ["agents", "Agents"],
  ["client", "Client"],
  ["responsible_lawyer", "Responsible lawyer"],
  ["team", "Team"],
  ["deadlines", "Deadlines"],
  ["data_quality", "Data quality"],
  ["registry_sync", "Registry sync"],
  ["created_at", "Created"],
  ["updated_at", "Updated"],
] as const;

type ColumnKey = (typeof COLUMN_OPTIONS)[number][0];

// The Mark column carries the record link and Edit dates, so it is always
// shown first and stays pinned while the other columns scroll (B4-ADJ-13).
function withMarkFirst(columns: ColumnKey[]): ColumnKey[] {
  return ["mark", ...columns.filter((column) => column !== "mark")];
}

const DEFAULT_COLUMNS: ColumnKey[] = [
  "mark",
  "application_numbers",
  "application_date",
  "renewal_due_date",
  "opposition_numbers",
  "classes",
  "jurisdiction",
  "status",
  "deadlines",
  "data_quality",
];

const EMPTY_FILTERS: IpPortfolioFilters = {
  query: null,
  client: [],
  proprietor: [],
  nice_class: [],
  jurisdiction: [],
  office: [],
  filing_phase: [],
  docket_status: [],
  deadline_state: [],
  opposition_only: false,
  registry_sync_state: [],
  include_inactive: false,
};

function one(value: string) {
  return value === "all" ? [] : [value];
}

function first(values: string[] | undefined) {
  return values?.[0] ?? "all";
}

export default function IpPortfolioPage() {
  const canView = useCapability("ip:read");
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<IpPortfolioFilters>(EMPTY_FILTERS);
  // What the person typed in the Nice class filter; null shows the applied classes.
  const [classDraft, setClassDraft] = useState<string | null>(null);
  const classParse = parseNiceClasses(classDraft ?? "");
  const classFilterError = classDraft !== null && classParse.errors.length
    ? classParse.errors.map((row) => row.message).join(" ")
    : null;
  const [queryDraft, setQueryDraft] = useState("");
  const [columns, setColumns] = useState<ColumnKey[]>(DEFAULT_COLUMNS);
  const [selectedViewId, setSelectedViewId] = useState("none");
  const [saveOpen, setSaveOpen] = useState(false);
  const [confirmingViewDelete, setConfirmingViewDelete] = useState(false);
  const [viewName, setViewName] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "grid" | "families" | "tracker">("list");
  const [editingDates, setEditingDates] = useState<EditablePortfolioDates | null>(null);
  const [familyGrouping, setFamilyGrouping] = useState<"mark" | "client">("mark");
  const [exportPreview, setExportPreview] = useState<Awaited<
    ReturnType<typeof previewIpPortfolioExport>
  > | null>(null);
  // BUG-018: track only exports queued/retried during this session so completed
  // jobs auto-download once while pre-existing completed history stays passive.
  const [pendingAutoDownloadIds, setPendingAutoDownloadIds] = useState<string[]>([]);
  const triggeredDownloadIdsRef = useRef<Set<string>>(new Set());

  const appDateRangeError = dateOrderError(
    filters.application_date_from,
    filters.application_date_to,
    "Application Date from",
    "Application Date to",
  );
  const renewalDateRangeError = dateOrderError(
    filters.renewal_due_from,
    filters.renewal_due_to,
    "Renewal Due Date from",
    "Renewal Due Date to",
  );
  const hasDateRangeError = Boolean(appDateRangeError || renewalDateRangeError);

  const listing = useInfiniteQuery({
    queryKey: ["ip", "portfolio", filters],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      fetchIpPortfolio(filters, {
        limit: 50,
        cursor: pageParam,
        include_total: pageParam == null,
      }),
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    enabled: canView && viewMode !== "tracker" && !hasDateRangeError,
  });
  const familyListing = useInfiniteQuery({
    queryKey: ["ip", "portfolio", "families", familyGrouping, filters],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      fetchIpPortfolioFamilies(filters, {
        grouping: familyGrouping,
        limit: 25,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    enabled: canView && viewMode === "families" && !hasDateRangeError,
  });
  const savedViews = useQuery({
    queryKey: ["ip", "portfolio", "views"],
    queryFn: listIpPortfolioSavedViews,
    enabled: canView,
  });
  const exports = useQuery({
    queryKey: ["ip", "portfolio", "exports"],
    queryFn: listIpPortfolioExports,
    enabled: canView,
    refetchInterval: (query) =>
      pendingAutoDownloadIds.length > 0
      || query.state.data?.jobs.some((job) => job.status === "pending" || job.status === "running")
        ? 1500
        : false,
  });

  useEffect(() => {
    if (pendingAutoDownloadIds.length === 0) return;
    const jobs = exports.data?.jobs ?? [];
    for (const id of pendingAutoDownloadIds) {
      const job = jobs.find((candidate) => candidate.id === id);
      if (!job) continue;
      if (job.status === "completed" && job.download_ready) {
        if (triggeredDownloadIdsRef.current.has(id)) continue;
        triggeredDownloadIdsRef.current.add(id);
        setPendingAutoDownloadIds((current) => current.filter((item) => item !== id));
        void downloadIpPortfolioExport(id)
          .then((blob) => {
            saveBlob(blob, `trademark-portfolio-${id}.csv`);
            toast.success("Portfolio export downloaded.");
          })
          .catch((error) => {
            toast.error(apiErrorMessage(error, "Could not download the portfolio export."));
          });
      } else if (job.status === "failed") {
        setPendingAutoDownloadIds((current) => current.filter((item) => item !== id));
        toast.error(job.error || "Portfolio export failed.");
      }
    }
  }, [exports.data?.jobs, pendingAutoDownloadIds]);
  const rows = useMemo(
    () => listing.data?.pages.flatMap((page) => page.rows) ?? [],
    [listing.data],
  );
  const counts = listing.data?.pages[0]?.counts;
  const selectedView = savedViews.data?.views.find((view) => view.id === selectedViewId);

  const saveView = useMutation({
    mutationFn: async () => {
      if (selectedView?.editable) {
        return updateIpPortfolioSavedView({
          id: selectedView.id,
          name: viewName.trim(),
          filters,
          columns,
          isDefault: selectedView.is_default,
          expectedVersion: selectedView.version,
          scope: selectedView.scope,
          teamId: selectedView.team_id,
        });
      }
      return createIpPortfolioSavedView({
        name: viewName.trim(),
        filters,
        columns,
      });
    },
    onSuccess: async (view) => {
      toast.success(selectedView?.editable ? "Saved view updated." : "View saved.");
      setSelectedViewId(view.id);
      setSaveOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["ip", "portfolio", "views"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not save this view.")),
  });

  const removeView = useMutation({
    mutationFn: deleteIpPortfolioSavedView,
    onSuccess: async () => {
      setSelectedViewId("none");
      setSaveOpen(false);
      toast.success("Saved view removed.");
      await queryClient.invalidateQueries({ queryKey: ["ip", "portfolio", "views"] });
    },
  });

  const previewExport = useMutation({
    mutationFn: () => previewIpPortfolioExport({ filters, columns: exportColumns(columns), rowLimit: 50000 }),
    onSuccess: setExportPreview,
    onError: (error) => toast.error(apiErrorMessage(error, "Could not preview the export.")),
  });

  const createExport = useMutation({
    mutationFn: () => {
      if (!exportPreview) throw new Error("Export preview is required.");
      return createIpPortfolioExport({
        filters,
        columns: exportColumns(columns),
        rowLimit: 50000,
        previewToken: exportPreview.preview_token,
      });
    },
    onSuccess: async (job) => {
      toast.success("Portfolio export queued.");
      setExportPreview(null);
      if (job?.id) {
        triggeredDownloadIdsRef.current.delete(job.id);
        setPendingAutoDownloadIds((current) => (current.includes(job.id) ? current : [...current, job.id]));
      }
      await queryClient.invalidateQueries({ queryKey: ["ip", "portfolio", "exports"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not queue the export.")),
  });

  const retryExport = useMutation({
    mutationFn: retryIpPortfolioExport,
    onSuccess: async (job) => {
      toast.success("Portfolio export requeued.");
      if (job?.id) {
        triggeredDownloadIdsRef.current.delete(job.id);
        setPendingAutoDownloadIds((current) => (current.includes(job.id) ? current : [...current, job.id]));
      }
      await queryClient.invalidateQueries({ queryKey: ["ip", "portfolio", "exports"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not retry the export.")),
  });

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setFilters((current) => ({ ...current, query: queryDraft.trim() || null }));
  };

  const applyView = (id: string) => {
    setSelectedViewId(id);
    if (id === "none") return;
    const view = savedViews.data?.views.find((candidate) => candidate.id === id);
    if (!view) return;
    setFilters(view.filters);
    setClassDraft(null);
    setQueryDraft(view.filters.query ?? "");
    setColumns(withMarkFirst(view.columns.filter(isColumnKey)));
    if (viewMode === "tracker") {
      const supported = new Set(["query", "renewal_tracker_state", "application_date_from",
        "application_date_to", "renewal_due_from", "renewal_due_to"]);
      const incompatible = Object.entries(view.filters).some(([key, value]) =>
        !supported.has(key) && (Array.isArray(value) ? value.length > 0 : Boolean(value)));
      if (incompatible || (view.filters.renewal_tracker_state?.length ?? 0) > 1) setViewMode("list");
    }
  };

  if (!canView) {
    return (
      <EmptyState
        title="IP portfolio access required"
        description="Your role does not include permission to view intellectual-property records."
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        eyebrow="Intellectual property"
        title="Trademark portfolio"
        actions={
          <>
            <div className="flex rounded-md border border-[var(--color-line)] p-0.5">
              <IconButton label="List view"
                size="sm"
                variant={viewMode === "list" ? "secondary" : "ghost"}
                onClick={() => setViewMode("list")}
              >
                <List className="h-4 w-4" aria-hidden />
              </IconButton>
              <IconButton label="Grid view"
                size="sm"
                variant={viewMode === "grid" ? "secondary" : "ghost"}
                onClick={() => setViewMode("grid")}
              >
                <LayoutGrid className="h-4 w-4" aria-hidden />
              </IconButton>
              <IconButton label="Family view"
                size="sm"
                variant={viewMode === "families" ? "secondary" : "ghost"}
                onClick={() => setViewMode("families")}
              >
                <Network className="h-4 w-4" aria-hidden />
              </IconButton>
              <IconButton label="Deadline tracker view" size="sm" variant={viewMode === "tracker" ? "secondary" : "ghost"} onClick={() => {
                  setClassDraft(null);
                  setFilters({ query: filters.query ?? null, renewal_tracker_state: filters.renewal_tracker_state?.slice(0, 1) ?? [],
                    application_date_from: filters.application_date_from, application_date_to: filters.application_date_to,
                    renewal_due_from: filters.renewal_due_from, renewal_due_to: filters.renewal_due_to });
                  setSelectedViewId("none");
                  setViewMode("tracker");
                }}>
                <CalendarClock className="h-4 w-4" aria-hidden />
              </IconButton>
            </div>
            <Select value={selectedViewId} onValueChange={applyView}>
              <SelectTrigger aria-label="Saved view" className="w-full min-w-0 sm:w-44">
                <SelectValue placeholder="Saved view" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Current filters</SelectItem>
                {(savedViews.data?.views ?? []).map((view) => (
                  <SelectItem key={view.id} value={view.id}>{view.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" href="/app/ip/portfolio/imports">
              <Upload className="h-4 w-4" aria-hidden /> Import
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setViewName(selectedView?.editable ? selectedView.name : "");
                setSaveOpen(true);
              }}
            >
              <BookmarkPlus className="h-4 w-4" aria-hidden />
              {selectedView?.editable ? "Update view" : "Save view"}
            </Button>
            <Button
              size="sm"
              disabled={previewExport.isPending || createExport.isPending}
              onClick={() => previewExport.mutate()}
            >
              {previewExport.isPending || createExport.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4" aria-hidden />
              )}
              Export
            </Button>
          </>
        }
      />

      {pendingAutoDownloadIds.length > 0 ? (
        <div
          role="status"
          data-testid="ip-portfolio-export-pending"
          className="flex min-w-0 items-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-ink)]"
        >
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[var(--color-brand-600)]" aria-hidden />
          <span>Preparing your Trademark Portfolio export — download will start automatically when ready...</span>
        </div>
      ) : null}

      {viewMode !== "tracker" ? <section aria-label="Portfolio controls" className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <form className="flex w-full min-w-0 gap-2 2xl:min-w-72 2xl:flex-1" onSubmit={submitSearch}>
            <div className="min-w-0 flex-1">
              <Label htmlFor="ip-portfolio-search" className="sr-only">
                Search marks and registry numbers
              </Label>
              <Input
                id="ip-portfolio-search"
                value={queryDraft}
                onChange={(event) => setQueryDraft(event.target.value)}
                placeholder="Mark, application number, opposition number"
              />
            </div>
            <IconButton label="Search portfolio" type="submit" variant="outline">
              <Search className="h-4 w-4" aria-hidden />
            </IconButton>
          </form>

          <div className="grid w-full min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 2xl:w-auto">
            <FilterSelect
              label="Jurisdiction"
              value={first(filters.jurisdiction)}
              options={[["all", "All jurisdictions"], ["IN", "India"], ["GB", "United Kingdom"], ["US", "United States"]]}
              onChange={(value) => setFilters((current) => ({ ...current, jurisdiction: one(value) }))}
            />
            <FilterSelect
              label="Phase"
              value={first(filters.filing_phase)}
              options={[["all", "All phases"], ["draft", "Draft"], ["pre_filing", "Pre-filing"], ["filed", "Filed"]]}
              onChange={(value) => setFilters((current) => ({ ...current, filing_phase: one(value) }))}
            />
            <FilterSelect
              label="Record status"
              value={first(filters.docket_status)}
              options={[["all", "All record statuses"], ["draft", "Particulars draft"], ["ready", "Particulars ready"], ["on_hold", "On hold"], ["closed", "Closed"]]}
              onChange={(value) => setFilters((current) => ({ ...current, docket_status: one(value) }))}
            />
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="w-full sm:w-auto" variant="outline" aria-label="Choose portfolio columns">
                <Settings2 className="h-4 w-4" aria-hidden /> Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto p-2">
              <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
              {COLUMN_OPTIONS.map(([key, label]) => {
                const checked = columns.includes(key);
                const pinned = key === "mark";
                return (
                  <label
                    key={key}
                    className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-[var(--color-bg-2)]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={pinned}
                      onChange={() => {
                        setColumns((current) =>
                          checked
                            ? current.length > 1
                              ? current.filter((column) => column !== key)
                              : current
                            : [...current, key],
                        );
                      }}
                    />
                    <span>{pinned ? `${label} (always shown)` : label}</span>
                  </label>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="w-full sm:w-auto" variant="outline" aria-label="More portfolio filters">
                <SlidersHorizontal className="h-4 w-4" aria-hidden /> Filters
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 space-y-3 p-3">
              <DropdownMenuLabel>Additional filters</DropdownMenuLabel>
              <div className="space-y-1">
                <Label htmlFor="portfolio-client-filter">Client</Label>
                <Input
                  id="portfolio-client-filter"
                  value={filters.client?.[0] ?? ""}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      client: event.target.value ? [event.target.value] : [],
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="portfolio-proprietor-filter">Proprietor</Label>
                <Input
                  id="portfolio-proprietor-filter"
                  value={filters.proprietor?.[0] ?? ""}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      proprietor: event.target.value ? [event.target.value] : [],
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="portfolio-class-filter">Nice classes</Label>
                <Input
                  id="portfolio-class-filter"
                  value={classDraft ?? (filters.nice_class ?? []).join(", ")}
                  placeholder="e.g. 9, 42"
                  aria-invalid={classFilterError ? true : undefined}
                  aria-describedby={classFilterError ? "portfolio-class-filter-error" : undefined}
                  onChange={(event) => {
                    const text = event.target.value;
                    setClassDraft(text);
                    const parsed = parseNiceClasses(text);
                    // An unreadable token keeps the last valid filter instead of silently widening it.
                    if (!parsed.errors.length) {
                      setFilters((current) => ({ ...current, nice_class: parsed.classes }));
                    }
                  }}
                />
                {classFilterError ? (
                  <p id="portfolio-class-filter-error" className="text-sm text-[var(--color-danger-500)]">
                    {classFilterError}
                  </p>
                ) : null}
              </div>
              <FilterSelect
                label="Deadline state"
                value={first(filters.deadline_state)}
                options={[
                  ["all", "All deadline states"],
                  ["open", "Open"],
                  ["unconfirmed", "Unconfirmed"],
                  ["overdue", "Overdue"],
                ]}
                onChange={(value) =>
                  setFilters((current) => ({ ...current, deadline_state: one(value) }))
                }
              />
              {([
                ["application_date_from", "Application Date from", undefined, false],
                ["application_date_to", "Application Date to", filters.application_date_from || undefined, Boolean(appDateRangeError)],
                ["renewal_due_from", "Renewal Due Date from", undefined, false],
                ["renewal_due_to", "Renewal Due Date to", filters.renewal_due_from || undefined, Boolean(renewalDateRangeError)],
              ] as const).map(([key, label, minDate, invalid]) => <div key={key} className="min-w-0 space-y-1.5">
                <Label htmlFor={`portfolio-${key}`}>{label}</Label>
                <Input
                  id={`portfolio-${key}`}
                  type="date"
                  min={minDate}
                  value={filters[key] ?? ""}
                  aria-invalid={invalid || undefined}
                  onChange={(event) => setFilters((current) => ({ ...current, [key]: event.target.value || null }))}
                />
              </div>)}
              {appDateRangeError ? (
                <p role="alert" className="text-xs text-[var(--color-danger-500)]">{appDateRangeError}</p>
              ) : null}
              {renewalDateRangeError ? (
                <p role="alert" className="text-xs text-[var(--color-danger-500)]">{renewalDateRangeError}</p>
              ) : null}
              <FilterSelect
                label="Registry freshness"
                value={first(filters.registry_sync_state)}
                options={[
                  ["all", "All freshness states"],
                  ["current", "Current"],
                  ["stale", "Stale"],
                  ["failed", "Failed"],
                  ["unavailable", "Unavailable"],
                ]}
                onChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    registry_sync_state:
                      value === "all"
                        ? []
                        : [value as "current" | "stale" | "failed" | "unavailable"],
                  }))
                }
              />
              <label className="flex min-h-9 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={filters.opposition_only ?? false}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      opposition_only: event.target.checked,
                    }))
                  }
                />
                Opposition records only
              </label>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {counts ? <PortfolioCounts counts={counts} /> : null}
      </section> : null}

      {viewMode === "tracker" ? <IpPortfolioRenewalTracker category={filters.renewal_tracker_state?.[0]} query={filters.query ?? null}
        dateFilters={{ application_date_from: filters.application_date_from, application_date_to: filters.application_date_to,
          renewal_due_from: filters.renewal_due_from, renewal_due_to: filters.renewal_due_to }}
        onDateFiltersChange={(dates) => setFilters((current) => ({ ...current, ...dates }))}
        onQueryChange={(query) => { setQueryDraft(query ?? ""); setFilters((current) => ({ ...current, query })); }}
        onCategoryChange={(category) => setFilters((current) => ({ ...current, renewal_tracker_state: category ? [category] : [] }))}
        onEdit={setEditingDates} /> : viewMode === "families" ? (
        <PortfolioFamilies
          grouping={familyGrouping}
          onGroupingChange={setFamilyGrouping}
          families={
            familyListing.data?.pages.flatMap((page) => page.families) ?? []
          }
          ungroupedCount={
            familyListing.data?.pages[0]?.ungrouped_member_count ?? 0
          }
          pending={familyListing.isPending}
          error={familyListing.error}
          hasNextPage={familyListing.hasNextPage}
          fetchingNextPage={familyListing.isFetchingNextPage}
          onRetry={() => familyListing.refetch()}
          onLoadMore={() => familyListing.fetchNextPage()}
        />
      ) : listing.isPending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading trademark portfolio">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : listing.isError ? (
        <QueryErrorState
          error={listing.error}
          title="Could not load the trademark portfolio"
          onRetry={() => listing.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No matching trademark records"
          description="Change the current filters or add a trademark record from the IP docket."
          action={<Button href="/app/ip">Open IP docket</Button>}
        />
      ) : (
        <>
          {viewMode === "list" ? (
            <>
              <PortfolioTable rows={rows} columns={columns} onEdit={setEditingDates} />
              <PortfolioCards rows={rows} columns={columns} onEdit={setEditingDates} />
            </>
          ) : (
            <PortfolioCards rows={rows} columns={columns} onEdit={setEditingDates} forceGrid />
          )}
          {listing.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                disabled={listing.isFetchingNextPage}
                onClick={() => listing.fetchNextPage()}
              >
                {listing.isFetchingNextPage ? "Loading" : "Load more"}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {editingDates ? <PortfolioDateEditor key={`${editingDates.docket_id}:${editingDates.current_version}`}
        row={editingDates} onClose={() => setEditingDates(null)} /> : null}

      <ExportQueue
        jobs={exports.data?.jobs ?? []}
        onRetry={(id) => retryExport.mutate(id)}
        onDownload={async (id) => {
          try {
            const blob = await downloadIpPortfolioExport(id);
            saveBlob(blob, `trademark-portfolio-${id}.csv`);
          } catch (error) {
            toast.error(apiErrorMessage(error, "Could not download the portfolio export."));
          }
        }}
      />

      <Dialog open={exportPreview !== null} onOpenChange={(open) => !open && setExportPreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm portfolio export</DialogTitle>
            <DialogDescription>
              {exportPreview?.row_count ?? 0} accessible records will be included
              {exportPreview?.truncated ? " up to the 50,000 row limit" : ""}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2 text-sm text-[var(--color-mute)]">
            <Badge>{exportPreview?.columns.length ?? 0} columns</Badge>
            <Badge tone="success">Permission scope checked</Badge>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setExportPreview(null)}>
              Cancel
            </Button>
            <Button disabled={createExport.isPending} onClick={() => createExport.mutate()}>
              {createExport.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4" aria-hidden />
              )}
              Queue export
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {selectedView?.editable ? "Update saved view" : "Save current view"}
            </DialogTitle>
            <DialogDescription>The current filters and visible columns will be saved.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="portfolio-view-name">View name</Label>
            <Input
              id="portfolio-view-name"
              value={viewName}
              maxLength={120}
              onChange={(event) => setViewName(event.target.value)}
              autoFocus
            />
          </div>
          <DialogFooter>
            {selectedView?.editable ? (
              <Button
                variant="ghost"
                disabled={removeView.isPending}
                onClick={() => setConfirmingViewDelete(true)}
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Delete
              </Button>
            ) : null}
            <Button
              disabled={viewName.trim().length === 0 || saveView.isPending}
              onClick={() => saveView.mutate()}
            >
              <Check className="h-4 w-4" aria-hidden /> Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmingViewDelete && selectedView?.editable ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirmingViewDelete(false);
          }}
          title={`Delete the saved view "${selectedView.name}"?`}
          description={
            selectedView.scope === "team"
              ? "It is shared with your team, so it disappears for everyone on the team. The portfolio records are not changed."
              : "Its saved filters and columns are removed. The portfolio records are not changed."
          }
          confirmLabel="Delete view"
          pendingLabel="Deleting…"
          onConfirm={() => removeView.mutateAsync(selectedView.id)}
          errorFallback="Could not remove this view."
          testId="portfolio-view-delete-dialog"
        />
      ) : null}
    </div>
  );
}

function PortfolioFamilies({
  grouping,
  onGroupingChange,
  families,
  ungroupedCount,
  pending,
  error,
  hasNextPage,
  fetchingNextPage,
  onRetry,
  onLoadMore,
}: {
  grouping: "mark" | "client";
  onGroupingChange: (value: "mark" | "client") => void;
  families: IpPortfolioFamily[];
  ungroupedCount: number;
  pending: boolean;
  error: Error | null;
  hasNextPage: boolean;
  fetchingNextPage: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label="Application families">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-y border-[var(--color-line)] py-3">
        <div className="flex rounded-md border border-[var(--color-line)] p-0.5">
          <Button
            size="sm"
            variant={grouping === "mark" ? "secondary" : "ghost"}
            onClick={() => onGroupingChange("mark")}
          >
            Mark families
          </Button>
          <Button
            size="sm"
            variant={grouping === "client" ? "secondary" : "ghost"}
            onClick={() => onGroupingChange("client")}
          >
            Client families
          </Button>
        </div>
        {ungroupedCount ? (
          <Badge tone="warning">{ungroupedCount} ungrouped applications</Badge>
        ) : null}
      </div>

      {pending ? (
        <div className="flex flex-col gap-2" role="status" aria-label="Loading application families">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : error ? (
        <QueryErrorState
          error={error}
          title="Could not load application families"
          onRetry={onRetry}
        />
      ) : families.length === 0 ? (
        <EmptyState
          title="No matching application families"
          description="The current portfolio filters do not contain grouped applications."
        />
      ) : (
        <div className="divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
          {families.map((family) => (
            <article
              key={family.family_key}
              className="min-w-0 py-5"
              data-testid={`ip-family-${family.family_key}`}
            >
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 px-1">
                <div className="min-w-0">
                  <h2 className="break-words text-base font-semibold">
                    {family.label || "Untitled family"}
                  </h2>
                  <p className="mt-1 text-xs text-[var(--color-mute)]">
                    {family.member_count} applications · {family.distinct_jurisdictions.join(", ") || "Jurisdiction pending"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {family.distinct_filing_phases.map((phase) => (
                    <Badge key={phase}>{phase.replaceAll("_", " ")}</Badge>
                  ))}
                </div>
              </div>

              <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {family.members.map((member) => (
                  <Link
                    key={member.application_id}
                    href={`/app/ip?docket=${encodeURIComponent(member.docket_id)}`}
                    className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-3 hover:border-[var(--color-brand-500)] hover:bg-[var(--color-bg-2)]"
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <strong className="min-w-0 break-words text-sm">
                        {member.primary_identifier ?? "Application number pending"}
                      </strong>
                      {member.overdue_deadline_count ? (
                        <Badge tone="warning">{member.overdue_deadline_count} overdue</Badge>
                      ) : null}
                    </div>
                    <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
                      {[member.jurisdiction, member.office].filter(Boolean).join(" · ") || "Office pending"}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium">{member.filing_phase.replaceAll("_", " ")}</span>
                      <span className="text-[var(--color-mute)]">v{member.lifecycle_version}</span>
                      <span className="text-[var(--color-mute)]">{member.open_deadline_count} open deadlines</span>
                    </div>
                  </Link>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}

      {hasNextPage ? (
        <div className="flex justify-center">
          <Button variant="outline" disabled={fetchingNextPage} onClick={onLoadMore}>
            {fetchingNextPage ? "Loading" : "Load more families"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function isColumnKey(value: string): value is ColumnKey {
  return COLUMN_OPTIONS.some(([key]) => key === value);
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="w-full min-w-0 2xl:w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([key, text]) => (
          <SelectItem key={key} value={key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PortfolioCounts({ counts }: { counts: NonNullable<IpPortfolioResponse["counts"]> }) {
  const items = [
    ["Total", counts.total],
    ["Complete", counts.complete_records],
    ["Incomplete", counts.incomplete_records],
    ["Unconfirmed deadlines", counts.unconfirmed_deadline_records],
    ["Overdue", counts.overdue_records],
    ["Stale sync", counts.stale_sync_records],
  ];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 border-y border-[var(--color-line)] py-3 text-sm">
      {items.map(([label, value]) => (
        <span key={label} className="flex items-baseline gap-1.5">
          <strong className="tabular-nums text-[var(--color-ink)]">{value}</strong>
          <span className="text-[var(--color-mute)]">{label}</span>
        </span>
      ))}
      {counts.sync_failure_records === null ? (
        <Badge tone="warning">Registry sync unavailable</Badge>
      ) : (
        <Badge tone={counts.sync_failure_records ? "warning" : "success"}>
          {counts.sync_failure_records} sync failures
        </Badge>
      )}
    </div>
  );
}

function PortfolioTable({ rows, columns, onEdit }: { rows: IpPortfolioRow[]; columns: ColumnKey[]; onEdit: (row: EditablePortfolioDates) => void }) {
  return (
    <div className="relative hidden min-w-0 overflow-x-auto border-y border-[var(--color-line)] md:block">
      <table className="w-full min-w-[980px] table-fixed border-collapse text-left text-sm">
        <thead className="bg-[var(--color-bg-2)] text-xs font-semibold text-[var(--color-mute)]">
          <tr>
            {columns.map((column) => (
              <th
                key={column}
                className={column === "mark"
                  ? "sticky left-0 z-[1] w-56 bg-[var(--color-bg-2)] px-3 py-2.5 shadow-[1px_0_0_var(--color-line)]"
                  : "w-44 px-3 py-2.5"}
              >
                {COLUMN_OPTIONS.find(([key]) => key === column)?.[1]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-line)]">
          {rows.map((row) => (
            <tr key={row.application_id} className="group align-top hover:bg-[var(--color-bg-2)]">
              {columns.map((column) => (
                <td
                  key={column}
                  className={column === "mark"
                    ? "sticky left-0 z-[1] bg-[var(--color-bg)] px-3 py-3 shadow-[1px_0_0_var(--color-line)] group-hover:bg-[var(--color-bg-2)]"
                    : "px-3 py-3"}
                >
                  <PortfolioValue row={row} column={column} onEdit={onEdit} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PortfolioCards({
  rows,
  columns,
  forceGrid = false,
  onEdit,
}: {
  rows: IpPortfolioRow[];
  columns: ColumnKey[];
  forceGrid?: boolean;
  onEdit: (row: EditablePortfolioDates) => void;
}) {
  return (
    <div
      className={
        forceGrid
          ? "grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3"
          : "flex flex-col divide-y divide-[var(--color-line)] border-y border-[var(--color-line)] md:hidden"
      }
    >
      {rows.map((row) => (
        <article
          key={row.application_id}
          className={`grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 py-4 ${
            forceGrid ? "rounded-md border border-[var(--color-line)] px-4" : ""
          }`}
        >
          {columns.map((column) => (
            <div key={column} className="contents">
              <span className="text-xs font-medium text-[var(--color-mute)]">
                {COLUMN_OPTIONS.find(([key]) => key === column)?.[1]}
              </span>
              <div className="min-w-0 text-sm">
                <PortfolioValue row={row} column={column} onEdit={onEdit} />
              </div>
            </div>
          ))}
        </article>
      ))}
    </div>
  );
}

function PortfolioValue({ row, column, onEdit }: { row: IpPortfolioRow; column: ColumnKey; onEdit: (row: EditablePortfolioDates) => void }) {
  switch (column) {
    case "mark":
      return (
        <div className="flex min-w-0 flex-wrap items-start gap-1">
          <Link href={`/app/ip?docket=${row.docket_id}`} className="min-w-0 break-words font-semibold text-[var(--color-brand-700)] hover:underline">
            {row.asset_title ?? row.docket_title}
          </Link>
          <PortfolioDateEditButton row={row} onEdit={onEdit} disabled={!row.is_active} />
        </div>
      );
    case "representation":
      return <ListValue values={row.representation_kinds} />;
    case "application_numbers":
      return <ListValue values={row.application_numbers} mono />;
    case "application_date":
      return <PortfolioDateValue value={row.source_application_on} state={row.source_application_state} />;
    case "renewal_due_date":
      return <PortfolioDateValue value={row.source_renewal_due_on} state={row.source_renewal_state} />;
    case "opposition_numbers":
      return <ListValue values={row.opposition_numbers} mono />;
    case "classes":
      return <ListValue values={row.nice_classes.map(String)} />;
    case "goods_services":
      return <ListValue values={row.goods_services} />;
    case "jurisdiction":
      return row.jurisdiction ?? "Not recorded";
    case "office":
      return row.office ?? "Not recorded";
    case "status": {
      // B4-ADJ-11: the headline is the mark's status (its filing phase, or an
      // import's source wording marked unverified); the docket's particulars
      // state is labelled beneath it and never reads as the mark's status.
      const status = portfolioStatus(row);
      return (
        <span className="flex min-w-0 flex-col items-start gap-1" data-testid={`ip-portfolio-status-${row.docket_id}`}>
          <Badge tone={status.unverified ? "warning" : "neutral"}>{status.label}</Badge>
          {status.unverified ? (
            <span className="text-xs text-[var(--color-mute)]">Filing phase: {phaseLabel(row.filing_phase)}</span>
          ) : null}
          <span className="text-xs text-[var(--color-mute)]">{recordStatusLabel(row.docket_status)}</span>
        </span>
      );
    }
    case "phase":
      return (
        <span>
          {phaseLabel(row.filing_phase)}
          <DeclaredStatus row={row} />
        </span>
      );
    case "proprietors":
      return <ListValue values={row.proprietors} />;
    case "agents":
      return <ListValue values={row.agents} />;
    case "client":
      return row.client_name ?? "Not linked";
    case "responsible_lawyer":
      return row.responsible_lawyer ?? "Not assigned";
    case "team":
      return row.team_name ?? "Firm-wide";
    case "deadlines":
      return (
        <span className="tabular-nums">
          {row.open_deadline_count} open · {row.unconfirmed_deadline_count} unconfirmed · {row.overdue_deadline_count} overdue
          {row.source_renewal_due_on ? (
            <span className="mt-1 block text-xs text-[var(--color-warning-700)]">
              Renewal (unverified source): <time dateTime={row.source_renewal_due_on}>{row.source_renewal_due_on}</time>
              <span className="block">Alert: {codeLabel(row.source_renewal_alert_status) || "not scheduled"}</span>
              {row.source_renewal_alert_status === "delivered" && row.source_renewal_alert_body ? (
                <details className="mt-2 min-w-0 text-[var(--color-ink)]">
                  <summary className="cursor-pointer text-xs font-medium">Renewal alert</summary>
                  <span
                    data-testid={`ip-source-renewal-alert-${row.docket_id}`}
                    className="mt-2 block whitespace-pre-wrap text-xs leading-5 [overflow-wrap:anywhere]"
                  >
                    {row.source_renewal_alert_body}
                  </span>
                </details>
              ) : null}
            </span>
          ) : null}
        </span>
      );
    case "data_quality":
      return row.record_complete ? (
        <Badge tone="success">Complete</Badge>
      ) : (
        <Badge tone="warning">{row.incomplete_reasons.length} gaps</Badge>
      );
    case "registry_sync":
      return (
        <Badge tone={row.registry_sync_state === "current" ? "success" : "warning"}>
          {codeLabel(row.registry_sync_state)}
        </Badge>
      );
    case "created_at":
      return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(
        new Date(row.application_created_at),
      );
    case "updated_at":
      return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(row.updated_at));
  }
}

/** Status a portfolio import's source declared; never shown as the legal phase. */
function DeclaredStatus({ row }: { row: IpPortfolioRow }) {
  if (!sourceStatusIsAhead(row)) return null;
  return (
    <span className="mt-1 block text-xs text-[var(--color-mute)]" data-testid={`ip-portfolio-declared-status-${row.docket_id}`}>
      Source status: {row.source_status_text} (unverified)
    </span>
  );
}

function ListValue({ values, mono = false }: { values: string[]; mono?: boolean }) {
  if (values.length === 0) return <span className="text-[var(--color-mute)]">Not recorded</span>;
  return <span className={mono ? "break-words font-mono text-xs" : "break-words"}>{values.join(", ")}</span>;
}

function ExportQueue({
  jobs,
  onDownload,
  onRetry,
}: {
  jobs: Array<{
    id: string;
    status: "pending" | "running" | "completed" | "failed";
    row_count: number | null;
    download_ready: boolean;
    error: string | null;
  }>;
  onDownload: (id: string) => Promise<void>;
  onRetry: (id: string) => void;
}) {
  if (jobs.length === 0) return null;
  return (
    <section aria-labelledby="portfolio-exports" className="border-t border-[var(--color-line)] pt-5">
      <h2 id="portfolio-exports" className="text-base font-semibold">
        Recent exports
      </h2>
      <div className="mt-2 flex flex-col divide-y divide-[var(--color-line)]">
        {/* The API returns the caller's latest 25 exports (GET /api/ip/portfolio/exports). */}
        <CappedList items={jobs} cap={5} noun="exports" serverLimit={25} testId="ip-portfolio-exports-cap" className="py-2">
        {(visibleJobs) => visibleJobs.map((job) => (
          <div key={job.id} className="flex min-w-0 items-center justify-between gap-3 py-2.5 text-sm">
            <div className="min-w-0">
              <span className="font-mono text-xs">{job.id.slice(0, 8)}</span>
              <span className="ml-2 text-[var(--color-mute)]">
                {job.status === "completed" ? `${job.row_count ?? 0} rows` : codeLabel(job.status)}
              </span>
              {job.error ? <span className="ml-2 text-red-700">{job.error}</span> : null}
            </div>
            {job.download_ready ? (
              <IconButton label="Download export" size="sm" variant="ghost" onClick={() => onDownload(job.id)}>
                <Download className="h-4 w-4" aria-hidden />
              </IconButton>
            ) : job.status === "pending" || job.status === "running" ? (
              <LoaderCircle className="h-4 w-4 animate-spin text-[var(--color-mute)]" aria-label="Export running" />
            ) : job.status === "failed" ? (
              <IconButton label="Retry export" size="sm" variant="ghost" onClick={() => onRetry(job.id)}>
                <RotateCcw className="h-4 w-4" aria-hidden />
              </IconButton>
            ) : null}
          </div>
        ))}
        </CappedList>
      </div>
    </section>
  );
}
