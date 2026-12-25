"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Archive,
  ArchiveRestore,
  Briefcase,
  Filter,
  Loader2,
  RotateCcw,
  UploadCloud,
  X,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { NewMatterDialog } from "@/components/app/NewMatterDialog";
import { CourtName } from "@/components/matters/CourtName";
import { MatterLifecycleDialog } from "@/components/matters/MatterLifecycleDialog";
import { MatterPortfolioReportDialog } from "@/components/matters/MatterPortfolioReportDialog";
import { MatterTagFilter } from "@/components/matters/MatterTagFilter";
import { NextHearingCell } from "@/components/matters/NextHearingCell";
import { RelatedMattersSearchPanel } from "@/components/matters/RelatedMattersSearchPanel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Tooltip, TooltipProvider } from "@/components/ui/Tooltip";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { MattersViews } from "@/components/app/HubViews";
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
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiErrorMessage } from "@/lib/api/config";
import {
  listMatterTags,
  listMatters,
  updateMatter,
} from "@/lib/api/endpoints";
import { listMattersWithIdleDays } from "@/lib/api/matters-ext";
import type { Matter } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { useServerPages } from "@/lib/use-server-pages";
import { formatLegalDate } from "@/lib/dates";
import { DISPOSED_MATTER_LABEL, FORUM_LEVEL_LABELS, forumLevelLabel } from "@/lib/display-labels";
import {
  claimFilterError,
  formatCompactClaimAmount,
  parseClaimAmountInput,
} from "@/lib/matter-claim";

// One server page per table page. Search, paging and the total all come from
// the server, so a Matter on a page nobody has opened yet is still found and
// Next always reaches the following page (Nov 24 workbook rows 4-5).
const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;
// MatterListFilters.q max_length on the API.
const SEARCH_MAX_LENGTH = 255;

const MATTER_FORUM_LEVELS = [
  "lower_court",
  "high_court",
  "supreme_court",
  "tribunal",
] as const;

type FilterState = {
  q: string;
  status: string;
  forum_level: string;
  /** Tag ids; a Matter matches when it carries any of them. */
  tags: string[];
  min_claim_amount: string;
  max_claim_amount: string;
  /** BUG-073: active idle-days filter from Portfolio deep link (?status=active&idle_days=30). */
  idle_days: number | null;
};

const EMPTY_FILTERS: FilterState = {
  q: "",
  status: "all",
  forum_level: "all",
  tags: [],
  min_claim_amount: "",
  max_claim_amount: "",
  idle_days: null,
};

type MatterPortfolioTab = "active" | "disposed";

const ALLOWED_URL_STATUSES = new Set(["intake", "active", "on_hold", "disposed"]);

type UrlFilterSyncResult = {
  tab?: MatterPortfolioTab;
  patch: Partial<FilterState>;
};

function filtersFromSearchParams(
  params: URLSearchParams | null,
): UrlFilterSyncResult | null {
  if (!params) return null;
  const patch: Partial<FilterState> = {};
  let tab: MatterPortfolioTab | undefined;
  const rawTab = (params.get("tab") ?? params.get("view") ?? "").trim().toLowerCase();
  if (rawTab === "disposed") {
    tab = "disposed";
  } else if (rawTab === "active") {
    tab = "active";
  }
  const rawStatus = params.get("status");
  if (rawStatus && ALLOWED_URL_STATUSES.has(rawStatus)) {
    if (rawStatus === "disposed") {
      tab = "disposed";
    } else {
      tab = "active";
      patch.status = rawStatus;
    }
  }
  const rawIdle = params.get("idle_days");
  if (rawIdle) {
    const parsed = Number.parseInt(rawIdle, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650) {
      patch.idle_days = parsed;
    }
  }
  const rawQ = params.get("q");
  if (rawQ?.trim()) {
    patch.q = rawQ.trim();
  }
  return tab !== undefined || Object.keys(patch).length > 0 ? { tab, patch } : null;
}

function SearchParamsFilterSync({
  onSync,
}: {
  onSync: (result: UrlFilterSyncResult | null) => void;
}) {
  const searchParams = useSearchParams();
  const key = searchParams?.toString() ?? "";
  useEffect(() => {
    onSync(filtersFromSearchParams(searchParams));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- synchronize strictly on URL query changes
  }, [key, onSync]);
  return null;
}

const MATTER_STATUSES = [
  { value: "intake", label: "Intake" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
] as const;

type MatterStatusValue = (typeof MATTER_STATUSES)[number]["value"];

const MATTER_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  MATTER_STATUSES.map((status) => [status.value, status.label]),
);
MATTER_STATUS_LABELS.disposed = DISPOSED_MATTER_LABEL;

function formatDate(value: string | null | undefined): string {
  // Standardized DD-MM-YYYY (BUG-044).
  return formatLegalDate(value);
}

/** A claim filter bound in minor units, or undefined when blank or invalid. */
function claimFilterMinor(value: string): number | undefined {
  const parsed = parseClaimAmountInput(value);
  return parsed.ok && parsed.minor !== null ? parsed.minor : undefined;
}

function TagCell({ matter }: { matter: Matter }) {
  const tags = matter.tags ?? [];
  if (tags.length === 0)
    return <span className="text-[var(--color-mute-2)]">—</span>;
  return (
    <div className="flex max-w-[150px] flex-wrap gap-1">
      {tags.slice(0, 2).map((tag) => (
        <Badge
          key={tag.id}
          tone="neutral"
          className="max-w-[120px] py-0.5"
        >
          <span className="block truncate" title={tag.name}>
            {tag.name}
          </span>
        </Badge>
      ))}
      {tags.length > 2 ? (
        <span className="text-xs text-[var(--color-mute)]">
          +{tags.length - 2}
        </span>
      ) : null}
    </div>
  );
}

export default function MattersPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<MatterPortfolioTab>("active");
  const [draftFilters, setDraftFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<FilterState>(EMPTY_FILTERS);
  // Below 1024 px the list comes first and the filters open from a button.
  // At 1024 px and wider the panel is always shown, whatever this says.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersToggleWrapRef = useRef<HTMLDivElement>(null);
  // Closing the filters hides the button that was just pressed. Hand focus to
  // the Filters button so it is not dropped to the top of the page. On a
  // laptop that button is not shown, cannot take focus, and nothing moves.
  function closeFilters() {
    setFiltersOpen(false);
    filtersToggleWrapRef.current?.querySelector("button")?.focus();
  }
  const syncFromUrl = useCallback((result: UrlFilterSyncResult | null) => {
    if (!result) return;
    if (result.tab !== undefined) {
      setActiveTab(result.tab);
    }
    if (Object.keys(result.patch).length > 0) {
      setDraftFilters((prev) => ({ ...prev, ...result.patch }));
      setAppliedFilters((prev) => ({ ...prev, ...result.patch }));
      if (result.patch.q !== undefined) {
        syncedSearchRef.current = result.patch.q;
        setSearchText(result.patch.q);
      }
    }
  }, []);
  const switchTab = useCallback((nextTab: MatterPortfolioTab) => {
    setActiveTab(nextTab);
    if (nextTab === "active") {
      setDraftFilters((prev) =>
        prev.status === "disposed" ? { ...prev, status: "all" } : prev,
      );
      setAppliedFilters((prev) =>
        prev.status === "disposed" ? { ...prev, status: "all" } : prev,
      );
    } else {
      setDraftFilters((prev) =>
        prev.idle_days !== null ? { ...prev, idle_days: null } : prev,
      );
      setAppliedFilters((prev) =>
        prev.idle_days !== null ? { ...prev, idle_days: null } : prev,
      );
    }
    if (typeof window !== "undefined") {
      const nextParams = new URLSearchParams(window.location.search);
      if (nextTab === "disposed") {
        nextParams.set("tab", "disposed");
        nextParams.delete("status");
        nextParams.delete("idle_days");
      } else {
        nextParams.delete("tab");
        if (nextParams.get("status") === "disposed") {
          nextParams.delete("status");
        }
      }
      const qs = nextParams.toString();
      const basePath = window.location.pathname || "/app/matters";
      window.history.replaceState(null, "", qs ? `${basePath}?${qs}` : basePath);
    }
  }, []);
  const canCreateMatter = useCapability("matters:create");
  const canBulkImportMatters = useCapability("matters:bulk_import");
  const canEditMatters = useCapability("matters:edit");
  const canArchiveMatters = useCapability("matters:archive");
  const listParams = useMemo(
    () => ({
      q: appliedFilters.q.trim() || undefined,
      status:
        activeTab === "disposed"
          ? "disposed"
          : appliedFilters.status === "all"
            ? undefined
            : appliedFilters.status,
      exclude_status:
        activeTab === "active" && appliedFilters.status === "all"
          ? "disposed"
          : undefined,
      forum_level:
        appliedFilters.forum_level === "all"
          ? undefined
          : appliedFilters.forum_level,
      tags: appliedFilters.tags.length > 0 ? appliedFilters.tags : undefined,
      min_claim_amount_minor: claimFilterMinor(appliedFilters.min_claim_amount),
      max_claim_amount_minor: claimFilterMinor(appliedFilters.max_claim_amount),
      ...(activeTab === "active" && appliedFilters.idle_days !== null
        ? { idle_days: appliedFilters.idle_days }
        : {}),
    }),
    [activeTab, appliedFilters],
  );
  // The table's search box and the filter panel's Search field are one
  // server query (`q`), so typing in either searches every Matter.
  const [searchText, setSearchText] = useState("");
  // The last search text copied into the filters. The debounce syncs only a
  // real change of the table search, so its mount run (and the run after
  // Apply or Reset, which already set `q`) cannot overwrite panel text typed
  // in the meantime.
  const syncedSearchRef = useRef("");
  useEffect(() => {
    const next = searchText.trim();
    if (next === syncedSearchRef.current) return;
    const handle = window.setTimeout(() => {
      syncedSearchRef.current = next;
      setAppliedFilters((prev) => (prev.q === next ? prev : { ...prev, q: next }));
      setDraftFilters((prev) => (prev.q === next ? prev : { ...prev, q: next }));
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [searchText]);
  const listKey = JSON.stringify(listParams);
  const {
    data,
    isPending,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPlaceholderData,
    refetch,
  } = useInfiniteQuery({
    queryKey: ["matters", "list", listParams],
    queryFn: ({ pageParam }) => {
      const requestParams = {
        limit: PAGE_SIZE,
        cursor: pageParam ?? null,
        include_total: pageParam === null,
        ...listParams,
      };
      return appliedFilters.idle_days !== null
        ? listMattersWithIdleDays(requestParams)
        : listMatters(requestParams);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    // Keep the table (and its search box) on screen while a new search loads.
    placeholderData: keepPreviousData,
  });
  const pager = useServerPages({
    listKey,
    data,
    hasNextPage: Boolean(hasNextPage),
    fetchNextPage,
    errorMessage: "Could not load the next page of matters.",
  });
  const tagQuery = useQuery({
    queryKey: ["matter-tags"],
    queryFn: listMatterTags,
    staleTime: 5 * 60_000,
  });
  const tagData = tagQuery.data;
  const [claimError, setClaimError] = useState<string | null>(null);
  const [lifecycleTarget, setLifecycleTarget] = useState<Matter | null>(null);
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const lifecycleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const statusMutation = useMutation({
    mutationFn: (input: { matter: Matter; status: MatterStatusValue }) => {
      if (!input.matter.updated_at) {
        throw new Error("Refresh this matter before changing its status.");
      }
      return updateMatter({
        matterId: input.matter.id,
        status: input.status,
        expected_updated_at: input.matter.updated_at,
      });
    },
    onSuccess: async (matter) => {
      await queryClient.invalidateQueries({ queryKey: ["matters"] });
      toast.success(
        `Status updated to ${MATTER_STATUS_LABELS[matter.status] ?? matter.status}.`,
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update matter status."));
    },
  });
  const updateStatus = statusMutation.mutate;
  const pendingStatusMatterId = statusMutation.isPending
    ? (statusMutation.variables?.matter.id ?? null)
    : null;

  const columns = useMemo<ColumnDef<Matter>[]>(
    () => [
      {
        accessorKey: "matter_code",
        header: "Code",
        cell: (ctx) => {
          const code = ctx.getValue<string>();
          return (
            <span
              className="block max-w-[120px] truncate whitespace-nowrap tabular-nums text-xs text-[var(--color-ink-2)]"
              title={code}
            >
              {code}
            </span>
          );
        },
      },
      {
        accessorKey: "title",
        header: "Matter",
        cell: (ctx) => {
          const title = ctx.getValue<string>();
          const partiesLine = ctx.row.original.client_name
            ? `v. ${ctx.row.original.opposing_party ?? "—"} · ${ctx.row.original.client_name}`
            : null;
          return (
            // Bounded width with ellipsis + native title so lengthy matter names
            // never push neighboring columns horizontally off-screen (BUG-11).
            <div className="flex min-w-0 max-w-[220px] flex-col xl:max-w-[260px]">
              <span
                className="block truncate font-semibold text-[var(--color-ink)]"
                title={title}
              >
                {title}
              </span>
              {partiesLine ? (
                <span
                  className="block truncate text-xs text-[var(--color-mute)]"
                  title={partiesLine}
                >
                  {partiesLine}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "forum_level",
        header: "Forum",
        cell: (ctx) => {
          const label = forumLevelLabel(ctx.getValue<string>(), "—");
          return (
            <span
              className="block max-w-[120px] truncate whitespace-nowrap"
              title={label !== "—" ? label : undefined}
            >
              {label}
            </span>
          );
        },
      },
      {
        accessorKey: "court_name",
        header: "Court",
        cell: (ctx) => {
          const courtName = ctx.getValue<string | null>();
          const trimmedCourt = courtName?.trim() || "";
          const hasWebsite = Boolean(trimmedCourt && ctx.row.original.court_website_url);
          return (
            <div
              className="min-w-0 max-w-[160px]"
              title={!hasWebsite && trimmedCourt ? trimmedCourt : undefined}
            >
              <CourtName
                name={courtName}
                websiteUrl={ctx.row.original.court_website_url}
                className="inline-flex max-w-full items-center [&>span]:min-w-0 [&>span]:truncate"
                testId={`matter-court-${ctx.row.original.id}`}
              />
            </div>
          );
        },
      },
      {
        accessorKey: "next_hearing_on",
        header: "Next Hearing",
        cell: (ctx) => <NextHearingCell matter={ctx.row.original} date={formatDate(ctx.getValue<string | null>())} />,
      },
      {
        accessorKey: "claim_amount_minor",
        header: "Claim",
        cell: (ctx) => {
          const compact = formatCompactClaimAmount(
            ctx.row.original.claim_amount_minor,
            ctx.row.original.claim_currency,
          );
          if (!compact) {
            return (
              <span className="whitespace-nowrap tabular-nums text-xs text-[var(--color-ink-2)]">
                —
              </span>
            );
          }
          const claimNode = (
            <span
              className="inline-block whitespace-nowrap tabular-nums text-xs text-[var(--color-ink-2)]"
              title={compact.isCompact ? compact.full : undefined}
              data-full-claim={compact.full}
              data-testid={`matter-claim-${ctx.row.original.id}`}
            >
              {compact.display}
            </span>
          );
          return compact.isCompact ? (
            <Tooltip label={compact.full}>{claimNode}</Tooltip>
          ) : (
            claimNode
          );
        },
      },
      {
        id: "tags",
        header: "Tags",
        cell: (ctx) => <TagCell matter={ctx.row.original} />,
      },
      {
        accessorKey: "has_stay",
        header: "Interim / Stay",
        cell: (ctx) => {
          const matter = ctx.row.original;
          return matter.has_stay || matter.has_interim_order ? (
            <div className="flex flex-wrap gap-1 whitespace-nowrap">
              {matter.has_stay ? <Badge tone="warning">Stay</Badge> : null}
              {matter.has_interim_order ? (
                <Badge tone="brand">Interim</Badge>
              ) : null}
            </div>
          ) : (
            <span className="text-[var(--color-mute-2)]">—</span>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: (ctx) => {
          const matter = ctx.row.original;
          if (!canEditMatters && !canArchiveMatters) {
            return <StatusBadge status={ctx.getValue<string>()} />;
          }
          const rowPending = pendingStatusMatterId === matter.id;
          const isReopen = matter.status === "disposed";
          return (
            <div
              className="flex items-center gap-2"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {canEditMatters && !isReopen ? (
                <select
                  aria-label={`Status for ${matter.matter_code}`}
                  className="h-8 w-[6.75rem] rounded-md border border-[var(--color-line)] bg-white px-1.5 text-[0.8125rem] text-[var(--color-ink)]"
                  value={matter.status}
                  disabled={rowPending || !matter.updated_at}
                  onChange={(event) => {
                    const nextStatus = event.target.value as MatterStatusValue;
                    if (nextStatus !== matter.status) {
                      updateStatus({ matter, status: nextStatus });
                    }
                  }}
                >
                  {MATTER_STATUSES.map((statusOption) => (
                    <option key={statusOption.value} value={statusOption.value}>
                      {statusOption.label}
                    </option>
                  ))}
                </select>
              ) : (
                <StatusBadge status={matter.status} />
              )}
              {canArchiveMatters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!matter.updated_at}
                  title={
                    matter.updated_at
                      ? undefined
                      : "Refresh this matter before changing its lifecycle."
                  }
                  data-testid={
                    isReopen ? "matter-reopen-trigger" : "matter-dispose-trigger"
                  }
                  onClick={(event) => {
                    lifecycleTriggerRef.current = event.currentTarget;
                    setLifecycleTarget(matter);
                    setLifecycleOpen(true);
                  }}
                >
                  {isReopen ? (
                    <ArchiveRestore className="h-4 w-4" aria-hidden />
                  ) : (
                    <Archive className="h-4 w-4" aria-hidden />
                  )}
                  {isReopen ? "Reopen" : "Dispose"}
                </Button>
              ) : null}
              {rowPending ? (
                <Loader2 className="h-4 w-4 animate-spin text-[var(--color-mute)]" />
              ) : null}
            </div>
          );
        },
      },
    ],
    [canArchiveMatters, canEditMatters, pendingStatusMatterId, updateStatus],
  );

  // The rows on screen: the current server page.
  const matters = pager.page?.matters ?? [];
  const matterTags = tagData?.tags ?? [];
  // A tag deleted leaves the filter, so the list never silently filters by a
  // tag that no longer exists.
  useEffect(() => {
    if (!tagData) return;
    const known = new Set(tagData.tags.map((tag) => tag.id));
    const prune = (prev: FilterState) =>
      prev.tags.every((id) => known.has(id))
        ? prev
        : { ...prev, tags: prev.tags.filter((id) => known.has(id)) };
    setDraftFilters(prune);
    setAppliedFilters(prune);
  }, [tagData]);
  const hasActiveFilters = Object.entries(appliedFilters).some(([key, value]) =>
    Array.isArray(value)
      ? value.length > 0
      : value !== EMPTY_FILTERS[key as keyof FilterState],
  );

  // The filters in force that a phone does not show until Filters is opened.
  // The search words are not counted: they stay on screen in the list's own
  // search box.
  const filtersInForce = [
    appliedFilters.status !== EMPTY_FILTERS.status,
    appliedFilters.forum_level !== EMPTY_FILTERS.forum_level,
    appliedFilters.tags.length > 0,
    appliedFilters.min_claim_amount.trim() !== "",
    appliedFilters.max_claim_amount.trim() !== "",
    appliedFilters.idle_days !== null,
  ].filter(Boolean).length;

  function applyFilters() {
    const error = claimFilterError(
      draftFilters.min_claim_amount,
      draftFilters.max_claim_amount,
    );
    setClaimError(error);
    if (error) return;
    const q = draftFilters.q.trim();
    syncedSearchRef.current = q;
    setAppliedFilters({ ...draftFilters, q });
    setSearchText(q);
    // On a phone the answer is the list, so make room for it.
    closeFilters();
  }

  function clearFilters() {
    setClaimError(null);
    syncedSearchRef.current = "";
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setSearchText("");
    closeFilters();
  }

  const filtersToggle = (
    <div className="lg:hidden" ref={filtersToggleWrapRef}>
      <Button
        type="button"
        variant="outline"
        aria-expanded={filtersOpen}
        aria-controls="matter-filters"
        onClick={() => setFiltersOpen((open) => !open)}
        data-testid="matter-filters-toggle"
      >
        <Filter className="h-4 w-4" aria-hidden />
        {filtersInForce > 0 ? `Filters (${filtersInForce})` : "Filters"}
      </Button>
    </div>
  );

  const filterPanel = (
    <div
      id="matter-filters"
      className={`${filtersOpen ? "flex" : "hidden lg:flex"} min-w-0 flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3`}
    >
      {/* From 1280 px the six filters and Apply share one compact row, so the list
          starts near the top of the screen while keeping every E2E-targeted filter visible. */}
      <div
        className="grid min-w-0 gap-x-2.5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))_repeat(2,minmax(0,0.9fr))_auto] xl:items-end"
        role="group"
        aria-label="Matter filters"
        data-testid="matter-filter-grid"
      >
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="matter-filter-q" className="text-xs">Search</Label>
          <Input
            id="matter-filter-q"
            value={draftFilters.q}
            onChange={(event) =>
              setDraftFilters((prev) => ({ ...prev, q: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyFilters();
              }
            }}
            placeholder="Party, code, court"
            maxLength={SEARCH_MAX_LENGTH}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label className="text-xs">Status</Label>
          <Select
            value={activeTab === "disposed" ? "disposed" : draftFilters.status}
            disabled={activeTab === "disposed"}
            onValueChange={(value) =>
              setDraftFilters((prev) => ({ ...prev, status: value }))
            }
          >
            <SelectTrigger aria-label="Matter status filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {activeTab === "disposed" ? (
                <SelectItem value="disposed">{DISPOSED_MATTER_LABEL}</SelectItem>
              ) : (
                <>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="intake">Intake</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="on_hold">On hold</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label className="text-xs">Forum</Label>
          <Select
            value={draftFilters.forum_level}
            onValueChange={(value) =>
              setDraftFilters((prev) => ({ ...prev, forum_level: value }))
            }
          >
            <SelectTrigger aria-label="Forum filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              {MATTER_FORUM_LEVELS.map((value) => (
                <SelectItem key={value} value={value}>
                  {FORUM_LEVEL_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label className="text-xs">Tag</Label>
          <MatterTagFilter
            value={draftFilters.tags}
            onChange={(next) =>
              setDraftFilters((prev) => ({ ...prev, tags: next }))
            }
            tags={matterTags}
            isPending={tagQuery.isPending}
            isError={tagQuery.isError}
            onRetry={() => void tagQuery.refetch()}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="matter-filter-min-claim" className="text-xs">Min claim</Label>
          <Input
            id="matter-filter-min-claim"
            inputMode="decimal"
            placeholder="e.g. 2,50,000"
            aria-invalid={claimError?.startsWith("Min") ? true : undefined}
            value={draftFilters.min_claim_amount}
            onChange={(event) =>
              setDraftFilters((prev) => ({
                ...prev,
                min_claim_amount: event.target.value,
              }))
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyFilters();
              }
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="matter-filter-max-claim" className="text-xs">Max claim</Label>
          <Input
            id="matter-filter-max-claim"
            inputMode="decimal"
            placeholder="e.g. 2,50,000"
            aria-invalid={claimError?.startsWith("Max") ? true : undefined}
            value={draftFilters.max_claim_amount}
            onChange={(event) =>
              setDraftFilters((prev) => ({
                ...prev,
                max_claim_amount: event.target.value,
              }))
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyFilters();
              }
            }}
          />
        </div>
        {claimError ? (
          <p
            role="alert"
            className="text-sm text-[var(--color-danger-700)] sm:col-span-2 lg:col-span-3 xl:order-last xl:col-span-full"
            data-testid="matter-claim-filter-error"
          >
            {claimError}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3 xl:col-span-1">
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={applyFilters}
          >
            <Filter className="h-4 w-4" /> Apply
          </Button>
          {activeTab === "active" && appliedFilters.idle_days !== null ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] py-1 pl-3 pr-1.5 text-xs font-medium text-[var(--color-ink-2)]"
              data-testid="matter-idle-days-pill"
            >
              Idle &gt; {appliedFilters.idle_days} days
              <Tooltip label="Clear idle days filter">
                <button
                  type="button"
                  aria-label="Clear idle days filter"
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--color-line)]"
                  onClick={() => {
                    setDraftFilters((prev) => ({ ...prev, idle_days: null }));
                    setAppliedFilters((prev) => ({ ...prev, idle_days: null }));
                  }}
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </Tooltip>
            </span>
          ) : null}
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              className="w-full sm:w-auto"
              onClick={clearFilters}
            >
              <RotateCcw className="h-4 w-4" /> Reset
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );

  const showFilterSurface = !isPending && (!isError || hasActiveFilters);

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-4">
      <Suspense fallback={null}>
        <SearchParamsFilterSync onSync={syncFromUrl} />
      </Suspense>
      <PageHeader
        title="Matters"
        description="Every matter in your workspace. Click a row to open the cockpit."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => router.push("/app/litigation-search")}
              data-testid="matters-open-company-search"
            >
              Litigant lookup
            </Button>
            <RelatedMattersSearchPanel initialQuery={searchText} />
            <MatterPortfolioReportDialog triggerLabel="Customise report" triggerSize="md" />
            {canBulkImportMatters ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => router.push("/app/matters/imports")}
                  data-testid="matter-import-trigger"
                >
                  <UploadCloud className="h-4 w-4" /> Bulk upload matters
                </Button>
                <Button
                  variant="outline"
                  onClick={() => router.push("/app/matters/bulk-update")}
                  data-testid="matter-bulk-update-trigger"
                >
                  <UploadCloud className="h-4 w-4" /> Bulk update matters
                </Button>
              </>
            ) : null}
            {canCreateMatter ? <NewMatterDialog opensFromLink /> : null}
          </div>
        }
      />
      <MattersViews current="matters" />

      {/* BUG-08 (2026-12-16): separate Active matters from Disposed matters,
          paired with the below-1024px Filters trigger on one compact row. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Matter views"
          data-testid="matters-view-tabs"
          className="inline-flex w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white sm:w-auto"
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const nextTab: MatterPortfolioTab =
              activeTab === "active" ? "disposed" : "active";
            switchTab(nextTab);
            document.getElementById(`matters-tab-${nextTab}`)?.focus();
          }}
        >
          {(
            [
              ["active", "Active matters"],
              ["disposed", "Disposed matters"],
            ] as const
          ).map(([tabValue, label]) => (
            <button
              key={tabValue}
              id={`matters-tab-${tabValue}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tabValue}
              tabIndex={activeTab === tabValue ? 0 : -1}
              data-testid={`matters-tab-${tabValue}`}
              onClick={() => switchTab(tabValue)}
              className={`min-w-0 flex-1 px-3 py-1.5 text-sm font-medium transition-colors sm:flex-none ${
                activeTab === tabValue
                  ? "bg-[var(--color-ink)] text-white"
                  : "text-[var(--color-ink-2)] hover:text-[var(--color-ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {showFilterSurface ? filtersToggle : null}
      </div>

      {/* A failed search keeps the filters on screen so it can be changed. */}
      {showFilterSurface ? filterPanel : null}

      {isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : isError ? (
        <div className="flex flex-col gap-3">
          <QueryErrorState
            title={hasActiveFilters ? "Could not search matters" : "Could not load matters"}
            error={error}
            onRetry={refetch}
          />
          {hasActiveFilters ? (
            <Button type="button" variant="outline" className="self-start" onClick={clearFilters}>
              <RotateCcw className="h-4 w-4" /> Reset filters
            </Button>
          ) : null}
        </div>
      ) : matters.length === 0 &&
        !hasActiveFilters &&
        !searchText.trim() &&
        !isPlaceholderData ? (
        <EmptyState
          icon={Briefcase}
          title={
            activeTab === "disposed"
              ? "No disposed matters"
              : "No matters yet"
          }
          description={
            activeTab === "disposed"
              ? "Matters you dispose of will appear here so your active portfolio stays focused."
              : canCreateMatter
                ? "Create your first matter to start tracking hearings, drafts, and billing."
                : "No matters are assigned to you yet. Ask an admin to add you to a matter."
          }
          action={
            activeTab === "disposed" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => switchTab("active")}
              >
                View active matters
              </Button>
            ) : canCreateMatter ? (
              <NewMatterDialog />
            ) : null
          }
        />
      ) : (
        <DataTable
          data={matters}
          columns={columns}
          filterPlaceholder="Search matters, codes, clients…"
          rowHref={(m) => `/app/matters/${encodeURIComponent(m.id)}`}
          getRowId={(m) => m.id}
          pinLastColumn={canEditMatters || canArchiveMatters}
          emptyState={
            <div className="flex flex-col items-center gap-3">
              <span>
                {activeTab === "disposed"
                  ? "No disposed matters match this search or these filters."
                  : "No matters match this search or these filters."}
              </span>
              <Button type="button" variant="outline" onClick={clearFilters}>
                <RotateCcw className="h-4 w-4" /> Reset filters
              </Button>
            </div>
          }
          server={{
            search: searchText,
            onSearchChange: setSearchText,
            pageIndex: pager.pageIndex,
            pageSize: PAGE_SIZE,
            totalCount: pager.firstPage?.total_count ?? null,
            canPreviousPage: pager.canPreviousPage,
            canNextPage: pager.canNextPage,
            busy: isFetchingNextPage || isPlaceholderData,
            allRowsLoaded: (data?.pages.length ?? 0) === 1 && !hasNextPage && !isPlaceholderData,
            searchMaxLength: SEARCH_MAX_LENGTH,
            onPreviousPage: pager.goToPreviousPage,
            onNextPage: () => void pager.goToNextPage(),
          }}
        />
      )}
      {lifecycleTarget ? (
        <MatterLifecycleDialog
          key={`${lifecycleTarget.id}:${lifecycleTarget.updated_at ?? ""}`}
          matter={lifecycleTarget}
          open={lifecycleOpen}
          returnFocusTo={lifecycleTriggerRef}
          onOpenChange={setLifecycleOpen}
          onChanged={async () => {
            await queryClient.invalidateQueries({ queryKey: ["matters"] });
          }}
        />
      ) : null}
      </div>
    </TooltipProvider>
  );
}
