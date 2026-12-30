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
  ChevronDown,
  Filter,
  Globe2,
  Loader2,
  MoreHorizontal,
  RotateCcw,
  SlidersHorizontal,
  UploadCloud,
  X,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { MattersViews } from "@/components/app/HubViews";
import { NewMatterDialog } from "@/components/app/NewMatterDialog";
import { CourtName } from "@/components/matters/CourtName";
import { MatterLifecycleDialog } from "@/components/matters/MatterLifecycleDialog";
import { MatterPortfolioReportDialog } from "@/components/matters/MatterPortfolioReportDialog";
import { MatterTagFilter } from "@/components/matters/MatterTagFilter";
import { NextHearingCell } from "@/components/matters/NextHearingCell";
import { RelatedMattersSearchPanel } from "@/components/matters/RelatedMattersSearchPanel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { DisabledReason } from "@/components/ui/DisabledReason";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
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
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { Tooltip, TooltipProvider } from "@/components/ui/Tooltip";
import { apiErrorMessage } from "@/lib/api/config";
import {
  listMatterTags,
  listMatters,
  transitionMatterStatus,
  updateMatter,
} from "@/lib/api/endpoints";
import { listMattersWithIdleDays } from "@/lib/api/matters-ext";
import type { Matter } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import {
  DISPOSED_MATTER_LABEL,
  FORUM_LEVEL_LABELS,
  forumLevelLabel,
} from "@/lib/display-labels";
import {
  claimFilterError,
  formatCompactClaimAmount,
  parseClaimAmountInput,
} from "@/lib/matter-claim";
import { useServerPages } from "@/lib/use-server-pages";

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
  "arbitration",
  "advisory",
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
const ALLOWED_URL_FORUM_LEVELS = new Set([
  "lower_court",
  "high_court",
  "supreme_court",
  "tribunal",
  "arbitration",
  "advisory",
]);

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
  const rawForum = (params.get("forum_level") ?? "").trim().toLowerCase();
  if (rawForum && ALLOWED_URL_FORUM_LEVELS.has(rawForum)) {
    patch.forum_level = rawForum;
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

type ActiveFilterChip = {
  id: string;
  label: string;
  removeLabel: string;
  testId?: string;
  onRemove: () => void;
};

export default function MattersPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<MatterPortfolioTab>("active");
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [claimInputs, setClaimInputs] = useState({ min: "", max: "" });
  const [claimError, setClaimError] = useState<string | null>(null);
  // R6: rows always start at the top; Filters opens on demand at every width
  // and applies changes immediately with removable chips.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersToggleWrapRef = useRef<HTMLDivElement>(null);
  const [relatedSearchOpen, setRelatedSearchOpen] = useState(false);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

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
      setAppliedFilters((prev) => ({ ...prev, ...result.patch }));
      if (result.patch.q !== undefined) {
        syncedSearchRef.current = result.patch.q;
        setSearchText(result.patch.q);
      }
    }
  }, []);

  const switchTab = useCallback((nextTab: MatterPortfolioTab) => {
    setActiveTab(nextTab);
    setSelectedIds([]);
    if (nextTab === "active") {
      setAppliedFilters((prev) =>
        prev.status === "disposed" ? { ...prev, status: "all" } : prev,
      );
    } else {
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
  const canBulkAct = canEditMatters || canArchiveMatters;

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

  // One search box for the whole page, debounced to the server query `q`.
  const [searchText, setSearchText] = useState("");
  const syncedSearchRef = useRef("");
  useEffect(() => {
    const next = searchText.trim();
    if (next === syncedSearchRef.current) return;
    const handle = window.setTimeout(() => {
      syncedSearchRef.current = next;
      setAppliedFilters((prev) => (prev.q === next ? prev : { ...prev, q: next }));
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

  // The rows on screen: the current server page.
  const matters = useMemo(() => pager.page?.matters ?? [], [pager.page?.matters]);
  const matterTags = useMemo(() => tagData?.tags ?? [], [tagData?.tags]);

  // Keep selection strictly scoped to rows visible on the current page.
  useEffect(() => {
    const visibleIds = new Set(matters.map((matter) => matter.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [matters]);

  // A tag deleted leaves the filter, so the list never silently filters by a
  // tag that no longer exists.
  useEffect(() => {
    if (!tagData) return;
    const known = new Set(tagData.tags.map((tag) => tag.id));
    setAppliedFilters((prev) =>
      prev.tags.every((id) => known.has(id))
        ? prev
        : { ...prev, tags: prev.tags.filter((id) => known.has(id)) },
    );
  }, [tagData]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedMatters = useMemo(
    () => matters.filter((matter) => selectedSet.has(matter.id)),
    [matters, selectedSet],
  );
  const allOnPageSelected =
    matters.length > 0 && selectedMatters.length === matters.length;

  const [lifecycleTarget, setLifecycleTarget] = useState<Matter | null>(null);
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const lifecycleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [bulkLifecycleOpen, setBulkLifecycleOpen] = useState(false);
  const [bulkLifecycleReason, setBulkLifecycleReason] = useState("");

  const bulkStatusMutation = useMutation({
    mutationFn: async (input: { targets: Matter[]; status: MatterStatusValue }) => {
      let updated = 0;
      const errors: string[] = [];
      for (const matter of input.targets) {
        if (!matter.updated_at) {
          errors.push(`${matter.matter_code}: refresh before changing status`);
          continue;
        }
        try {
          await updateMatter({
            matterId: matter.id,
            status: input.status,
            expected_updated_at: matter.updated_at,
          });
          updated += 1;
        } catch (err) {
          errors.push(
            `${matter.matter_code}: ${apiErrorMessage(err, "could not update status")}`,
          );
        }
      }
      return { updated, errors, status: input.status };
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["matters"] });
      const label = MATTER_STATUS_LABELS[result.status] ?? result.status;
      if (result.updated > 0 && result.errors.length === 0) {
        setSelectedIds([]);
        toast.success(
          result.updated === 1
            ? `Status updated to ${label}.`
            : `Updated ${result.updated} matters to ${label}.`,
        );
      } else if (result.updated > 0) {
        toast.error(
          `Updated ${result.updated} matters; ${result.errors.length} failed (${result.errors[0]}).`,
        );
      } else if (result.errors.length > 0) {
        toast.error(result.errors[0]);
      }
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update matter status."));
    },
  });

  const bulkLifecycleMutation = useMutation({
    mutationFn: async (input: {
      targets: Matter[];
      toStatus: "disposed" | "intake";
      reason: string;
    }) => {
      let changed = 0;
      const errors: string[] = [];
      const normalizedReason = input.reason.trim().replace(/\s+/g, " ");
      for (const matter of input.targets) {
        if (!matter.updated_at) {
          errors.push(`${matter.matter_code}: refresh before changing lifecycle`);
          continue;
        }
        try {
          await transitionMatterStatus({
            matterId: matter.id,
            to_status: input.toStatus,
            expected_from_status: matter.status as
              | "active"
              | "intake"
              | "on_hold"
              | "disposed",
            expected_updated_at: matter.updated_at,
            reason: normalizedReason,
          });
          changed += 1;
        } catch (err) {
          errors.push(
            `${matter.matter_code}: ${apiErrorMessage(err, "could not change lifecycle")}`,
          );
        }
      }
      return { changed, errors, toStatus: input.toStatus };
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["matters"] });
      const verb = result.toStatus === "disposed" ? "Disposed" : "Reopened";
      if (result.changed > 0 && result.errors.length === 0) {
        setSelectedIds([]);
        setBulkLifecycleOpen(false);
        setBulkLifecycleReason("");
        toast.success(`${verb} ${result.changed} matters.`);
      } else if (result.changed > 0) {
        setBulkLifecycleOpen(false);
        setBulkLifecycleReason("");
        toast.error(
          `${verb} ${result.changed} matters; ${result.errors.length} failed (${result.errors[0]}).`,
        );
      } else if (result.errors.length > 0) {
        toast.error(result.errors[0]);
      }
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not change matter lifecycle."));
    },
  });

  const toggleRowSelection = useCallback((matterId: string, checked: boolean) => {
    setSelectedIds((prev) =>
      checked
        ? prev.includes(matterId)
          ? prev
          : [...prev, matterId]
        : prev.filter((id) => id !== matterId),
    );
  }, []);

  const toggleAllOnPage = useCallback(
    (checked: boolean) => {
      setSelectedIds(checked ? matters.map((matter) => matter.id) : []);
    },
    [matters],
  );

  const columns = useMemo<ColumnDef<Matter>[]>(() => {
    const baseColumns: ColumnDef<Matter>[] = [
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
        cell: (ctx) => (
          <NextHearingCell
            matter={ctx.row.original}
            date={formatDate(ctx.getValue<string | null>())}
          />
        ),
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
        // R6: rows show status cleanly without inline dropdowns or Dispose buttons;
        // status and lifecycle actions live in the bulk bar and the matter menu.
        cell: (ctx) => <StatusBadge status={ctx.getValue<string>()} />,
      },
    ];

    if (!canBulkAct) return baseColumns;

    const selectColumn: ColumnDef<Matter> = {
      id: "select",
      enableSorting: false,
      header: () => (
        <input
          type="checkbox"
          aria-label="Select all matters on this page"
          checked={allOnPageSelected}
          onChange={(event) => toggleAllOnPage(event.target.checked)}
          className="h-4 w-4 rounded border-[var(--color-line)] accent-[var(--color-brand-700)]"
          data-testid="matters-select-all"
        />
      ),
      cell: (ctx) => {
        const matter = ctx.row.original;
        const checked = selectedSet.has(matter.id);
        return (
          <div
            className="flex items-center"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <input
              type="checkbox"
              aria-label={`Select ${matter.matter_code}`}
              checked={checked}
              onChange={(event) => toggleRowSelection(matter.id, event.target.checked)}
              className="h-4 w-4 rounded border-[var(--color-line)] accent-[var(--color-brand-700)]"
              data-testid={`matter-select-${matter.id}`}
            />
          </div>
        );
      },
    };

    return [selectColumn, ...baseColumns];
  }, [allOnPageSelected, canBulkAct, selectedSet, toggleAllOnPage, toggleRowSelection]);

  const updateClaimInputs = useCallback((nextMin: string, nextMax: string) => {
    setClaimInputs({ min: nextMin, max: nextMax });
    const err = claimFilterError(nextMin, nextMax);
    setClaimError(err);
    if (err) return;
    setAppliedFilters((prev) =>
      prev.min_claim_amount === nextMin && prev.max_claim_amount === nextMax
        ? prev
        : { ...prev, min_claim_amount: nextMin, max_claim_amount: nextMax },
    );
  }, []);

  const hasActiveFilters = Object.entries(appliedFilters).some(([key, value]) =>
    Array.isArray(value)
      ? value.length > 0
      : value !== EMPTY_FILTERS[key as keyof FilterState],
  );

  const activeChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (activeTab === "active" && appliedFilters.status !== "all") {
      const label = MATTER_STATUS_LABELS[appliedFilters.status] ?? appliedFilters.status;
      chips.push({
        id: "status",
        label: `Status: ${label}`,
        removeLabel: `Clear status: ${label}`,
        onRemove: () => setAppliedFilters((prev) => ({ ...prev, status: "all" })),
      });
    }
    if (appliedFilters.forum_level !== "all") {
      const label =
        FORUM_LEVEL_LABELS[appliedFilters.forum_level] ?? appliedFilters.forum_level;
      chips.push({
        id: "forum",
        label: `Forum: ${label}`,
        removeLabel: `Clear forum: ${label}`,
        onRemove: () =>
          setAppliedFilters((prev) => ({ ...prev, forum_level: "all" })),
      });
    }
    for (const tagId of appliedFilters.tags) {
      const name = matterTags.find((tag) => tag.id === tagId)?.name ?? "Tag";
      chips.push({
        id: `tag:${tagId}`,
        label: `Tag: ${name}`,
        removeLabel: `Clear tag: ${name}`,
        onRemove: () =>
          setAppliedFilters((prev) => ({
            ...prev,
            tags: prev.tags.filter((id) => id !== tagId),
          })),
      });
    }
    if (appliedFilters.min_claim_amount.trim()) {
      chips.push({
        id: "min-claim",
        label: `Min claim: ${appliedFilters.min_claim_amount.trim()}`,
        removeLabel: "Dismiss minimum claim",
        onRemove: () => updateClaimInputs("", claimInputs.max),
      });
    }
    if (appliedFilters.max_claim_amount.trim()) {
      chips.push({
        id: "max-claim",
        label: `Max claim: ${appliedFilters.max_claim_amount.trim()}`,
        removeLabel: "Dismiss maximum claim",
        onRemove: () => updateClaimInputs(claimInputs.min, ""),
      });
    }
    if (activeTab === "active" && appliedFilters.idle_days !== null) {
      chips.push({
        id: "idle-days",
        label: `Idle > ${appliedFilters.idle_days} days`,
        removeLabel: "Clear idle days filter",
        testId: "matter-idle-days-pill",
        onRemove: () =>
          setAppliedFilters((prev) => ({ ...prev, idle_days: null })),
      });
    }
    return chips;
  }, [activeTab, appliedFilters, claimInputs.max, claimInputs.min, matterTags, updateClaimInputs]);

  const filtersInForce = activeChips.length;

  function clearFilters() {
    setClaimError(null);
    setClaimInputs({ min: "", max: "" });
    syncedSearchRef.current = "";
    setAppliedFilters(EMPTY_FILTERS);
    setSearchText("");
    closeFilters();
  }

  const filtersToggle = (
    <div ref={filtersToggleWrapRef}>
      <Button
        type="button"
        variant="outline"
        size="md"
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
      hidden={!filtersOpen}
      className={`${filtersOpen ? "flex" : "hidden"} min-w-0 flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3`}
    >
      <div
        className="grid min-w-0 gap-x-2.5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[repeat(3,minmax(0,1fr))_repeat(2,minmax(0,0.9fr))_auto] xl:items-end"
        role="group"
        aria-label="Matter filters"
        data-testid="matter-filter-grid"
      >
        <div className="flex min-w-0 flex-col gap-1">
          <Label className="text-xs">Status</Label>
          <Select
            value={activeTab === "disposed" ? "disposed" : appliedFilters.status}
            disabled={activeTab === "disposed"}
            onValueChange={(value) =>
              setAppliedFilters((prev) => ({ ...prev, status: value }))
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
            value={appliedFilters.forum_level}
            onValueChange={(value) =>
              setAppliedFilters((prev) => ({ ...prev, forum_level: value }))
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
            value={appliedFilters.tags}
            onChange={(next) =>
              setAppliedFilters((prev) => ({ ...prev, tags: next }))
            }
            tags={matterTags}
            isPending={tagQuery.isPending}
            isError={tagQuery.isError}
            onRetry={() => void tagQuery.refetch()}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="matter-filter-min-claim" className="text-xs">
            Min claim
          </Label>
          <Input
            id="matter-filter-min-claim"
            inputMode="decimal"
            placeholder="e.g. 2,50,000"
            aria-invalid={claimError?.startsWith("Min") ? true : undefined}
            value={claimInputs.min}
            onChange={(event) => updateClaimInputs(event.target.value, claimInputs.max)}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="matter-filter-max-claim" className="text-xs">
            Max claim
          </Label>
          <Input
            id="matter-filter-max-claim"
            inputMode="decimal"
            placeholder="e.g. 2,50,000"
            aria-invalid={claimError?.startsWith("Max") ? true : undefined}
            value={claimInputs.max}
            onChange={(event) => updateClaimInputs(claimInputs.min, event.target.value)}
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
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearFilters}
            >
              <RotateCcw className="h-4 w-4" aria-hidden /> Reset
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={closeFilters}
            data-testid="matter-filters-done"
          >
            Done
          </Button>
        </div>
      </div>
    </div>
  );

  const activeFilterChipsRow =
    activeChips.length > 0 ? (
      <div
        className="flex flex-wrap items-center gap-2"
        aria-label="Active filters"
        data-testid="matter-active-filter-chips"
      >
        {activeChips.map((chip) => (
          <span
            key={chip.id}
            data-testid={chip.testId ?? `matter-filter-chip-${chip.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] py-1 pl-3 pr-1.5 text-xs font-medium text-[var(--color-ink-2)]"
          >
            {chip.label}
            <Tooltip label={chip.removeLabel}>
              <button
                type="button"
                aria-label={chip.removeLabel}
                className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--color-line)]"
                onClick={chip.onRemove}
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </Tooltip>
          </span>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset
        </Button>
      </div>
    ) : null;

  const isDisposedTab = activeTab === "disposed";
  const normalizedBulkLifecycleReason = bulkLifecycleReason
    .trim()
    .replace(/\s+/g, " ");
  const bulkLifecycleDisabledReason =
    normalizedBulkLifecycleReason.length < 10 ||
    normalizedBulkLifecycleReason.split(" ").length < 2
      ? "Enter a brief reason (at least 10 characters and two words) before confirming."
      : null;

  const bulkActionBar =
    canBulkAct && selectedMatters.length > 0 ? (
      <div
        role="region"
        aria-label="Bulk matter actions"
        data-testid="matters-bulk-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-brand-300)] bg-[var(--color-surface)] px-3 py-2"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--color-ink)]">
          <span className="tabular-nums">
            {selectedMatters.length}{" "}
            {selectedMatters.length === 1 ? "matter" : "matters"} selected
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedIds([])}
          >
            Clear
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEditMatters && !isDisposedTab ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={bulkStatusMutation.isPending}
                  data-testid="matters-bulk-status-trigger"
                >
                  {bulkStatusMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : null}
                  Change status <ChevronDown className="h-4 w-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {MATTER_STATUSES.map((option) => (
                  <DropdownMenuItem
                    key={option.value}
                    data-testid={`matters-bulk-status-${option.value}`}
                    onSelect={() =>
                      bulkStatusMutation.mutate({
                        targets: selectedMatters,
                        status: option.value,
                      })
                    }
                  >
                    {option.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {canArchiveMatters ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid={
                isDisposedTab ? "matter-reopen-trigger" : "matter-dispose-trigger"
              }
              onClick={(event) => {
                lifecycleTriggerRef.current = event.currentTarget;
                if (selectedMatters.length === 1) {
                  setLifecycleTarget(selectedMatters[0]);
                  setLifecycleOpen(true);
                } else {
                  setBulkLifecycleReason("");
                  setBulkLifecycleOpen(true);
                }
              }}
            >
              {isDisposedTab ? (
                <ArchiveRestore className="h-4 w-4" aria-hidden />
              ) : (
                <Archive className="h-4 w-4" aria-hidden />
              )}
              {isDisposedTab ? "Reopen" : "Dispose"}
            </Button>
          ) : null}
        </div>
      </div>
    ) : null;

  const showFilterSurface = !isPending && (!isError || hasActiveFilters);

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-4">
        <Suspense fallback={null}>
          <SearchParamsFilterSync onSync={syncFromUrl} />
        </Suspense>
        <PageHeader
          title="Matters"
          description="Every matter in your workspace. Click a row to open it."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {canCreateMatter ? <NewMatterDialog opensFromLink /> : null}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    type="button"
                    variant="outline"
                    size="md"
                    label="More matter actions"
                    data-testid="matters-more-actions"
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem
                    data-testid="matters-open-company-search"
                    onSelect={() => router.push("/app/litigation-search")}
                  >
                    <Globe2 className="h-4 w-4" aria-hidden />
                    Litigant lookup
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="related-matters-search-open"
                    onSelect={() => setRelatedSearchOpen(true)}
                  >
                    <Globe2 className="h-4 w-4" aria-hidden />
                    Related matters across India
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="portfolio-report-open"
                    onSelect={() => setReportDialogOpen(true)}
                  >
                    <SlidersHorizontal className="h-4 w-4" aria-hidden />
                    Customise report
                  </DropdownMenuItem>
                  {canBulkImportMatters || canEditMatters ? (
                    <>
                      <DropdownMenuSeparator />
                      {canBulkImportMatters ? (
                        <DropdownMenuItem
                          data-testid="matter-import-trigger"
                          onSelect={() => router.push("/app/matters/imports")}
                        >
                          <UploadCloud className="h-4 w-4" aria-hidden />
                          Bulk upload matters
                        </DropdownMenuItem>
                      ) : null}
                      {canEditMatters ? (
                        <DropdownMenuItem
                          data-testid="matter-bulk-update-trigger"
                          onSelect={() => router.push("/app/matters/bulk-update")}
                        >
                          <UploadCloud className="h-4 w-4" aria-hidden />
                          Bulk update matters
                        </DropdownMenuItem>
                      ) : null}
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        />
        <MattersViews current="matters" />

        {/* Secondary header dialogs opened from the ⋯ menu. */}
        <RelatedMattersSearchPanel
          initialQuery={searchText}
          open={relatedSearchOpen}
          onOpenChange={setRelatedSearchOpen}
          hideTrigger
        />
        <MatterPortfolioReportDialog
          open={reportDialogOpen}
          onOpenChange={setReportDialogOpen}
          hideTrigger
        />

        {/* Active / Disposed tabs sit directly above the list toolbar. */}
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
          {showFilterSurface &&
          (isError ||
            (matters.length === 0 &&
              !hasActiveFilters &&
              !searchText.trim() &&
              !isPlaceholderData)) ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
              <Input
                id="matter-filter-q"
                type="search"
                maxLength={255}
                aria-label="Search matters"
                placeholder="Search matters, codes, clients…"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                className="max-w-sm"
              />
              {filtersToggle}
            </div>
          ) : null}
        </div>

        {/* Removable active filter chips and on-demand filter panel. */}
        {showFilterSurface ? activeFilterChipsRow : null}
        {showFilterSurface ? filterPanel : null}
        {bulkActionBar}

        {isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : isError ? (
          <div className="flex flex-col gap-3">
            <QueryErrorState
              title={
                hasActiveFilters
                  ? "Could not search matters"
                  : "Could not load matters"
              }
              error={error}
              onRetry={refetch}
            />
            {hasActiveFilters ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={clearFilters}
              >
                <RotateCcw className="h-4 w-4" aria-hidden /> Reset filters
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
              activeTab === "disposed" ? "No disposed matters" : "No matters yet"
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
            searchInputId="matter-filter-q"
            searchAriaLabel="Search matters"
            filterPlaceholder="Search matters, codes, clients…"
            toolbarSlot={showFilterSurface ? filtersToggle : null}
            rowHref={(m) => `/app/matters/${encodeURIComponent(m.id)}`}
            getRowId={(m) => m.id}
            pinLastColumn={false}
            emptyState={
              <div className="flex flex-col items-center gap-3">
                <span>
                  {activeTab === "disposed"
                    ? "No disposed matters match this search or these filters."
                    : "No matters match this search or these filters."}
                </span>
                <Button type="button" variant="outline" onClick={clearFilters}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> Reset filters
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
              allRowsLoaded:
                (data?.pages.length ?? 0) === 1 &&
                !hasNextPage &&
                !isPlaceholderData,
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
              setSelectedIds([]);
              await queryClient.invalidateQueries({ queryKey: ["matters"] });
            }}
          />
        ) : null}

        <Dialog open={bulkLifecycleOpen} onOpenChange={setBulkLifecycleOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {isDisposedTab
                  ? `Reopen ${selectedMatters.length} matters`
                  : `Dispose ${selectedMatters.length} matters`}
              </DialogTitle>
              <DialogDescription>
                {isDisposedTab
                  ? "Selected matters will reopen in Intake status with this reason recorded in each matter's audit trail."
                  : "Selected matters will move to Disposed matters with this reason recorded in each matter's audit trail."}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bulk-lifecycle-reason">Reason</Label>
              <Textarea
                id="bulk-lifecycle-reason"
                rows={3}
                value={bulkLifecycleReason}
                onChange={(event) => setBulkLifecycleReason(event.target.value)}
                placeholder={
                  isDisposedTab
                    ? "e.g. Restored following review order."
                    : "e.g. Final order received and matter closed."
                }
                data-testid="matter-lifecycle-reason"
              />
            </div>
            <DialogFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-end">
              {bulkLifecycleDisabledReason ? (
                <DisabledReason
                  id="bulk-lifecycle-why"
                  className="mr-auto"
                >
                  {bulkLifecycleDisabledReason}
                </DisabledReason>
              ) : null}
              <Button
                type="button"
                variant="outline"
                onClick={() => setBulkLifecycleOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={
                  bulkLifecycleMutation.isPending ||
                  Boolean(bulkLifecycleDisabledReason)
                }
                aria-describedby={
                  bulkLifecycleDisabledReason ? "bulk-lifecycle-why" : undefined
                }
                data-testid="matter-lifecycle-confirm"
                onClick={() =>
                  bulkLifecycleMutation.mutate({
                    targets: selectedMatters,
                    toStatus: isDisposedTab ? "intake" : "disposed",
                    reason: bulkLifecycleReason,
                  })
                }
              >
                {bulkLifecycleMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    Saving…
                  </>
                ) : isDisposedTab ? (
                  `Reopen ${selectedMatters.length} matters`
                ) : (
                  `Dispose ${selectedMatters.length} matters`
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
