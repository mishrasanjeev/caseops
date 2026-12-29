"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Bell,
  BellOff,
  Bookmark,
  ExternalLink,
  Link2,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";

import { AssistedOfficialCaptureCard } from "@/components/case-tracking/AssistedOfficialCaptureCard";
import { BulkOrderImportBar } from "@/components/case-tracking/BulkOrderImportBar";
import { Badge } from "@/components/ui/Badge";
import { STATUS_TEXT, StatusMarker } from "@/components/ui/StatusMarker";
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
import { MattersViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { ApiError, apiErrorMessage } from "@/lib/api/config";
import {
  createCaseTrackingBookmark,
  fetchCaseTrackingStatus,
  listCaseTrackingBookmarks,
  listCaseTrackingUpdates,
  refreshCaseTrackingBookmark,
  searchTrackedCases,
  updateCaseTrackingBookmark,
  type CaseTrackingBookmarkRecord,
  type CaseTrackingSearchInput,
  type CaseTrackingUpdateRecord,
} from "@/lib/api/endpoints";
import {
  linkMatterCase,
  resolveMatterCase,
  searchMatterCases,
  type MatterAwareSearchResponse,
  type MatterAwareSearchResult,
} from "@/lib/api/case-tracking-matter-resolution";
import { matterCaseIdentityGapMessage } from "@/lib/case-tracking-identity-gap";
import { apiOrExternalHref } from "@/lib/safe-href";
import { enumLabel } from "@/lib/display-labels";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";

// Bookmark search and paging run on the server (Nov 27 workbook, row 6): a
// bookmark on a page the browser has not loaded is still found, and the count
// is the server total, never the length of the loaded rows.
const BOOKMARK_PAGE_SIZE = 50;
const BOOKMARK_SEARCH_MAX_LENGTH = 120;
const SEARCH_DEBOUNCE_MS = 300;
const BOOKMARK_SEARCH_PARAM = "bookmarkSearch";

type BookmarkLookupState = {
  status: "searching" | "empty" | "results" | "error";
  results: MatterAwareSearchResult[];
  error: string | null;
};

function buildBookmarkSearchInput(
  bookmark: CaseTrackingBookmarkRecord,
): CaseTrackingSearchInput | null {
  const tracking = bookmark.tracked_case;
  const partyText = (tracking.party_names ?? [])
    .map((party) => party.trim())
    .filter(Boolean)
    .join(" ");
  const titleText = (tracking.case_title || "").trim();
  const cleanQuery =
    partyText ||
    (titleText && titleText.toLowerCase() !== "provider-normalized case" ? titleText : "");
  const cleanCaseNumber = (tracking.case_number || "").trim();
  const cleanCourtCode = (tracking.court_code || "").trim();
  const cleanCourtName = (tracking.court_name || "").trim();
  const cleanCnr = (tracking.cnr_number || "").trim();
  const metaState =
    typeof tracking.metadata?.state === "string" ? tracking.metadata.state.trim() : "";

  if (
    !cleanQuery &&
    !cleanCaseNumber &&
    !cleanCourtCode &&
    !cleanCourtName &&
    !cleanCnr &&
    !metaState
  ) {
    return null;
  }

  return {
    query: cleanQuery || null,
    cnr_number: cleanCnr || null,
    case_number: cleanCaseNumber || null,
    court_code: cleanCourtCode || null,
    ...(cleanCourtName ? { court_name: cleanCourtName } : {}),
    ...(metaState ? { state: metaState } : {}),
  };
}

export default function CaseTrackingPage() {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const matterId = searchParams.get("matterId");
  const [query, setQuery] = useState(searchParams.get("query") ?? "");
  const [cnr, setCnr] = useState(searchParams.get("cnr") ?? "");
  const [caseNumber, setCaseNumber] = useState(searchParams.get("caseNumber") ?? "");
  const [courtCode, setCourtCode] = useState(searchParams.get("courtCode") ?? "");
  const [courtName, setCourtName] = useState(searchParams.get("courtName") ?? "");
  const [stateFilter, setStateFilter] = useState(searchParams.get("state") ?? "");
  const initialCourtName = searchParams.get("court");
  const [selectedBookmarkId, setSelectedBookmarkId] = useState<string | null>(null);
  const [bookmarkLookups, setBookmarkLookups] = useState<Record<string, BookmarkLookupState>>({});
  // Aishwarya 2026-12-03 sweep: "Delete bookmark" asks first.
  const [deletingBookmark, setDeletingBookmark] = useState<CaseTrackingBookmarkRecord | null>(null);
  const [linkedCandidateToken, setLinkedCandidateToken] = useState<string | null>(null);
  const [bookmarkSearch, setBookmarkSearch] = useState(
    () => searchParams.get(BOOKMARK_SEARCH_PARAM) ?? "",
  );
  const [bookmarkQuery, setBookmarkQuery] = useState(() => bookmarkSearch.trim());
  useEffect(() => {
    const handle = window.setTimeout(() => setBookmarkQuery(bookmarkSearch.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [bookmarkSearch]);
  useEffect(() => {
    // Keep the search in the address so reload, Back and a shared link reopen it.
    const url = new URL(window.location.href);
    if (bookmarkQuery) url.searchParams.set(BOOKMARK_SEARCH_PARAM, bookmarkQuery);
    else url.searchParams.delete(BOOKMARK_SEARCH_PARAM);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [bookmarkQuery]);

  const status = useQuery({
    queryKey: ["case-tracking", "status"],
    queryFn: fetchCaseTrackingStatus,
    staleTime: 60_000,
  });
  const bookmarks = useInfiniteQuery({
    queryKey: ["case-tracking", "bookmarks", { q: bookmarkQuery }],
    queryFn: ({ pageParam }) =>
      listCaseTrackingBookmarks({
        q: bookmarkQuery || undefined,
        limit: BOOKMARK_PAGE_SIZE,
        cursor: pageParam,
        include_total: pageParam === null,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const bookmarkRows = bookmarks.data?.pages.flatMap((page) => page.bookmarks) ?? [];
  const bookmarkTotal = bookmarks.data?.pages[0]?.total_count ?? null;
  const bookmarkSearchPending =
    bookmarkSearch.trim() !== bookmarkQuery || bookmarks.isPlaceholderData;
  const updates = useQuery({
    queryKey: ["case-tracking", "updates", selectedBookmarkId],
    queryFn: () => listCaseTrackingUpdates(selectedBookmarkId as string),
    enabled: Boolean(selectedBookmarkId),
    staleTime: 30_000,
  });

  const searchMutation = useMutation({
    mutationFn: async (input: CaseTrackingSearchInput): Promise<MatterAwareSearchResponse> => {
      if (!matterId) {
        return searchTrackedCases(input);
      }
      try {
        return await searchMatterCases({ matterId, input });
      } catch (err) {
        const problemCode =
          err instanceof ApiError && err.data && typeof err.data === "object"
            ? (err.data as { code?: unknown }).code
            : null;
        if (
          err instanceof ApiError &&
          err.status === 409 &&
          problemCode !== "paid_provider_blocked_for_test"
        ) {
          return searchTrackedCases(input);
        }
        throw err;
      }
    },
  });
  const matterResolution = useMutation({
    mutationFn: resolveMatterCase,
    onMutate: () => {
      setLinkedCandidateToken(null);
      matterLink.reset();
    },
  });
  const matterLink = useMutation({
    mutationFn: linkMatterCase,
    onSuccess: (bookmark, selection) => {
      setLinkedCandidateToken(selection.linkToken);
      setSelectedBookmarkId(bookmark.id);
      queryClient.invalidateQueries({ queryKey: ["case-tracking", "bookmarks"] });
    },
  });
  const bookmarkMutation = useMutation({
    mutationFn: createCaseTrackingBookmark,
    onSuccess: (bookmark) => {
      setSelectedBookmarkId(bookmark.id);
      queryClient.invalidateQueries({ queryKey: ["case-tracking", "bookmarks"] });
    },
  });
  const refreshMutation = useMutation({
    mutationFn: refreshCaseTrackingBookmark,
    onSuccess: async (response) => {
      setSelectedBookmarkId(response.bookmark.id);
      const hearingQueryKeys = [
        ["matters"],
        ["calendar", "month"],
        ["calendar", "week"],
        ["calendar", "day"],
        ["calendar", "summary"],
      ];
      await Promise.all(hearingQueryKeys.map(queryKey => queryClient.cancelQueries({ queryKey })));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["case-tracking"] }),
        ...hearingQueryKeys.map(queryKey => queryClient.invalidateQueries({ queryKey })),
      ]);
    },
    // A failed refresh still records provider health, the error and the
    // recovery window on the tracked case; reload it so the row is not stale.
    onError: () => queryClient.invalidateQueries({ queryKey: ["case-tracking"] }),
  });
  const updateMutation = useMutation({
    mutationFn: ({
      bookmarkId,
      input,
    }: {
      bookmarkId: string;
      input: { notification_enabled?: boolean; is_archived?: boolean };
    }) => updateCaseTrackingBookmark(bookmarkId, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["case-tracking"] });
    },
  });

  async function findMatchingCaseForBookmark(bookmark: CaseTrackingBookmarkRecord) {
    const input = buildBookmarkSearchInput(bookmark);
    if (!input) {
      setBookmarkLookups((current) => ({
        ...current,
        [bookmark.id]: {
          status: "empty",
          results: [],
          error: null,
        },
      }));
      return;
    }
    setBookmarkLookups((current) => ({
      ...current,
      [bookmark.id]: {
        status: "searching",
        results: [],
        error: null,
      },
    }));
    try {
      let response: MatterAwareSearchResponse;
      if (bookmark.matter_id) {
        try {
          response = await searchMatterCases({ matterId: bookmark.matter_id, input });
        } catch (err) {
          const problemCode =
            err instanceof ApiError && err.data && typeof err.data === "object"
              ? (err.data as { code?: unknown }).code
              : null;
          if (
            err instanceof ApiError &&
            err.status === 409 &&
            problemCode !== "paid_provider_blocked_for_test"
          ) {
            response = await searchTrackedCases(input);
          } else {
            throw err;
          }
        }
      } else {
        response = await searchTrackedCases(input);
      }
      setBookmarkLookups((current) => ({
        ...current,
        [bookmark.id]: {
          status: response.results.length > 0 ? "results" : "empty",
          results: response.results,
          error: null,
        },
      }));
    } catch (err) {
      setBookmarkLookups((current) => ({
        ...current,
        [bookmark.id]: {
          status: "error",
          results: [],
          error: apiErrorMessage(
            err,
            "Could not search for matching cases right now. Try again.",
          ),
        },
      }));
    }
  }

  const configured = Boolean(status.data?.enabled && status.data.configured);
  const trimmedCnr = cnr.trim();
  const cnrFormatValid = /^[A-Za-z0-9]{16}$/.test(trimmedCnr.replace(/[\s-]/g, ""));
  const hasNonCnrCriterion = Boolean(
    query.trim() ||
      caseNumber.trim() ||
      courtCode.trim() ||
      courtName.trim() ||
      stateFilter.trim(),
  );
  const hasSearchInput = Boolean(trimmedCnr || hasNonCnrCriterion);
  const showNonStandardCnrHint = Boolean(trimmedCnr && !cnrFormatValid && hasNonCnrCriterion);
  const canSearch = configured && hasSearchInput;

  if (status.isPending || bookmarks.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (status.isError) {
    return (
      <QueryErrorState
        title="Could not load case tracking"
        error={status.error}
        onRetry={() => status.refetch()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Case tracking"
        description="Bookmark provider-normalized court cases and receive durable in-app notifications when orders, judgments, hearings, or status change."
        actions={
          <Link href="/app/litigation-search">
            <Button variant="outline" size="sm" data-testid="case-tracking-open-company-search">
              Litigant lookup
            </Button>
          </Link>
        }
      />
      <MattersViews current="case-tracking" />

      {matterId || initialCourtName ? (
        <Card data-testid="matter-case-resolution">
          <CardHeader>
            <CardTitle as="h2" className="text-base">Find this matter on eCourts</CardTitle>
            <CardDescription>
              {initialCourtName
                ? `${initialCourtName}. CaseOps checks the saved Matter identifiers before showing a match.`
                : "CaseOps checks the saved Matter identifiers before showing a match."}
            </CardDescription>
          </CardHeader>
          {matterId ? (
            <CardContent className="space-y-3">
              <Button
                type="button"
                disabled={!configured || matterResolution.isPending}
                onClick={() => matterResolution.mutate(matterId)}
                data-testid="matter-case-resolve-submit"
              >
                <Search className="h-4 w-4" aria-hidden />
                Find matching case
              </Button>
              {matterResolution.isError ? (
                <p role="alert" className="text-sm text-[var(--color-danger)]">
                  {apiErrorMessage(matterResolution.error, "eCourts lookup is unavailable. Try again later.")}
                </p>
              ) : null}
              {matterResolution.data?.status === "insufficient_identifiers" ? (
                <p role="status" data-testid="matter-case-identity-gap" data-reason={matterResolution.data.reason ?? "missing_identifiers"}>
                  {matterCaseIdentityGapMessage(matterResolution.data)}
                </p>
              ) : null}
              {matterResolution.data?.status === "no_match" ? (
                <p role="status">No matching eCourts case found. Check the Matter identifiers or use the search below.</p>
              ) : null}
              {matterResolution.data?.status === "multiple_matches" ? (
                <p role="status">Multiple verified candidates remain. Review their case details; CaseOps will not choose one automatically.</p>
              ) : null}
              {matterResolution.data?.status === "matched" ? (
                <p role="status">One case matches the Matter identifiers.</p>
              ) : null}
              {matterLink.isError ? (
                <p role="alert" className="text-sm text-[var(--color-danger)]" data-testid="matter-case-link-error">
                  {apiErrorMessage(matterLink.error, "Could not link this case. Find it again and retry.")}
                </p>
              ) : null}
              {matterResolution.data?.results.map((result, index) => (
                <div key={`${result.cnr_number ?? result.case_number}-${index}`} className="border-t border-[var(--color-line)] pt-3" data-testid="matter-case-candidate">
                  <CaseSummary
                    title={result.case_title}
                    court={result.court_name}
                    status={result.current_status}
                    stage={result.current_stage}
                    nextHearing={result.next_hearing_on}
                  />
                  <p className="mt-1 text-xs text-[var(--color-mute)]">{result.cnr_number ?? result.case_number}</p>
                  {linkedCandidateToken === result.link_token ? (
                    <p role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="matter-case-linked">
                      Linked to this Matter.
                      <Link href={`/app/matters/${encodeURIComponent(matterId)}`} className="font-medium text-[var(--color-brand-600)] hover:underline">View Matter</Link>
                    </p>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      className="mt-2"
                      disabled={matterLink.isPending}
                      onClick={() => matterLink.mutate({ matterId, linkToken: result.link_token })}
                      data-testid="matter-case-link-submit"
                    >
                      <Link2 className="h-4 w-4" aria-hidden />
                      Link to matter
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      <Card data-testid="case-tracking-search">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Search className="h-4 w-4" aria-hidden />
            Search case
          </CardTitle>
          <CardDescription>
            Enter any available details such as case name or party, CNR number, case number, court code, court name, or state. eCourtsIndia is used only through a configured provider adapter.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="grid gap-2 md:grid-cols-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.75fr)_minmax(0,1fr)_minmax(0,.85fr)_auto]"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSearch || searchMutation.isPending) return;
              setLinkedCandidateToken(null);
              matterLink.reset();
              searchMutation.mutate({
                query: query.trim() || null,
                cnr_number: cnr.trim() || null,
                case_number: caseNumber.trim() || null,
                court_code: courtCode.trim() || null,
                ...(courtName.trim() ? { court_name: courtName.trim() } : {}),
                ...(stateFilter.trim() ? { state: stateFilter.trim() } : {}),
              });
            }}
          >
            <Input
              aria-label="Case name or party search"
              data-testid="case-tracking-query"
              placeholder="Case name, party, advocate, or keyword"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Input
              aria-label="CNR number"
              data-testid="case-tracking-cnr"
              placeholder="CNR number"
              value={cnr}
              onChange={(event) => setCnr(event.target.value)}
            />
            <Input
              aria-label="Case number"
              data-testid="case-tracking-case-number"
              placeholder="Case number"
              value={caseNumber}
              onChange={(event) => setCaseNumber(event.target.value)}
            />
            <Input
              aria-label="Court code"
              data-testid="case-tracking-court-code"
              placeholder="Court code"
              value={courtCode}
              onChange={(event) => setCourtCode(event.target.value)}
            />
            <Input
              aria-label="Court name"
              data-testid="case-tracking-court-name"
              placeholder="Court name (optional)"
              value={courtName}
              onChange={(event) => setCourtName(event.target.value)}
            />
            <Input
              aria-label="State"
              data-testid="case-tracking-state"
              placeholder="State (optional)"
              value={stateFilter}
              onChange={(event) => setStateFilter(event.target.value)}
            />
            <Button
              type="submit"
              disabled={!canSearch || searchMutation.isPending}
              data-testid="case-tracking-search-submit"
            >
              <Search className="h-4 w-4" aria-hidden />
              Search
            </Button>
          </form>
          {showNonStandardCnrHint ? (
            <p className="text-xs text-[var(--color-mute)]" data-testid="case-tracking-cnr-hint">
              This CNR is not a standard 16-character eCourts CNR; CaseOps will still run your search using the other criteria you entered.
            </p>
          ) : null}

          {searchMutation.isError ? (
            <p
              className="text-sm text-[var(--color-danger)]"
              data-testid="case-tracking-search-error"
            >
              {apiErrorMessage(
                searchMutation.error,
                "Search could not be completed. Check your connection and try again.",
              )}
            </p>
          ) : null}
          {bookmarkMutation.isError ? (
            <p
              className="text-sm text-[var(--color-danger)]"
              data-testid="case-tracking-bookmark-error"
            >
              {apiErrorMessage(
                bookmarkMutation.error,
                "Could not bookmark this case. Try again.",
              )}
            </p>
          ) : null}
          {matterLink.isError && !matterResolution.data?.results.some(
            (result) => result.link_token === matterLink.variables?.linkToken,
          ) ? (
            <p role="alert" className="text-sm text-[var(--color-danger)]" data-testid="matter-search-link-error">
              {apiErrorMessage(matterLink.error, "Could not link this case. Find it again and retry.")}
            </p>
          ) : null}
          {searchMutation.isSuccess ? (
            searchMutation.data.results.length ? (
              <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]">
                {searchMutation.data.results.map((result) => (
                  <SearchResultRow
                    key={`${result.provider}:${result.cnr_number ?? result.case_number}`}
                    result={result}
                    busy={bookmarkMutation.isPending || matterLink.isPending}
                    matterContext={Boolean(matterId)}
                    scopeMatterId={matterId ?? null}
                    linked={
                      Boolean(result.linked_to_matter) ||
                      Boolean(result.link_token && linkedCandidateToken === result.link_token)
                    }
                    onLink={result.link_token && matterId
                      ? () => matterLink.mutate({ matterId, linkToken: result.link_token as string })
                      : undefined}
                    onBookmark={() =>
                      bookmarkMutation.mutate({
                        provider: result.provider,
                        cnr_number: result.cnr_number,
                        case_number: result.case_number,
                        court_code: result.court_code,
                        court_name: result.court_name,
                        case_title: result.case_title,
                        party_names: result.party_names,
                        current_status: result.current_status,
                        current_stage: result.current_stage,
                        next_hearing_on: result.next_hearing_on,
                        matter_id: null,
                        notification_enabled: true,
                        metadata: {},
                      })
                    }
                  />
                ))}
              </div>
            ) : (
              <p
                className="text-sm text-[var(--color-mute)]"
                data-testid="case-tracking-search-empty"
              >
                No matching case found. No cases matched your search — check the available details and try again.
              </p>
            )
          ) : null}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card data-testid="case-tracking-bookmarks">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bookmark className="h-4 w-4" aria-hidden />
              Bookmarks
            </CardTitle>
            <CardDescription>In-app only notifications for bookmarked cases.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {refreshMutation.isError ? (
              <p
                className="text-sm text-[var(--color-danger)]"
                role="alert"
                data-testid="case-tracking-refresh-error"
              >
                {apiErrorMessage(
                  refreshMutation.error,
                  "Could not refresh this case. Check your connection and try again.",
                )}
              </p>
            ) : null}
            {updateMutation.isError ? (
              <p
                className="text-sm text-[var(--color-danger)]"
                role="alert"
                data-testid="case-tracking-bookmark-update-error"
              >
                {apiErrorMessage(updateMutation.error, "Could not update this bookmark. Try again.")}
              </p>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-mute)]"
                  aria-hidden
                />
                <Input
                  type="search"
                  aria-label="Search bookmarks"
                  data-testid="case-tracking-bookmark-search"
                  className="pl-9"
                  placeholder="Matter code, CNR, case number, title or party"
                  maxLength={BOOKMARK_SEARCH_MAX_LENGTH}
                  value={bookmarkSearch}
                  onChange={(event) => setBookmarkSearch(event.target.value)}
                />
              </div>
              {bookmarkSearch ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setBookmarkSearch("")}
                  data-testid="case-tracking-bookmark-search-clear"
                >
                  Clear search
                </Button>
              ) : null}
            </div>
            <p
              role="status"
              aria-live="polite"
              className="text-xs text-[var(--color-mute)]"
              data-testid="case-tracking-bookmark-count"
            >
              {bookmarks.isError || bookmarkTotal === null
                ? null
                : bookmarkSearchPending
                  ? "Searching bookmarks..."
                  : bookmarkQuery
                    ? `${bookmarkTotal} ${bookmarkTotal === 1 ? "bookmark matches" : "bookmarks match"} "${bookmarkQuery}". Showing ${bookmarkRows.length}.`
                    : `Showing ${bookmarkRows.length} of ${bookmarkTotal} ${bookmarkTotal === 1 ? "bookmark" : "bookmarks"}.`}
            </p>
            {bookmarks.isError && !bookmarks.data ? (
              <QueryErrorState
                title={bookmarkQuery ? "Could not search bookmarks" : "Could not load bookmarks"}
                error={bookmarks.error}
                onRetry={() => bookmarks.refetch()}
              />
            ) : bookmarkRows.length ? (
              <>
                <div
                  className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]"
                  data-testid="case-tracking-bookmark-list"
                  aria-busy={bookmarkSearchPending}
                >
                  {bookmarkRows.map((bookmark) => (
                    <BookmarkRow
                      key={bookmark.id}
                      bookmark={bookmark}
                      selected={selectedBookmarkId === bookmark.id}
                      configured={configured}
                      busy={
                        refreshMutation.isPending ||
                        updateMutation.isPending ||
                        bookmarkMutation.isPending ||
                        matterLink.isPending
                      }
                      lookup={bookmarkLookups[bookmark.id] ?? null}
                      onSelect={() => setSelectedBookmarkId(bookmark.id)}
                      onRefresh={() => refreshMutation.mutate(bookmark.id)}
                      onFindCase={() => void findMatchingCaseForBookmark(bookmark)}
                      onConfirmCandidate={(candidate) => {
                        if (candidate.link_token && bookmark.matter_id) {
                          matterLink.mutate({
                            matterId: bookmark.matter_id,
                            linkToken: candidate.link_token,
                          });
                        } else {
                          bookmarkMutation.mutate({
                            provider: candidate.provider,
                            cnr_number: candidate.cnr_number,
                            case_number: candidate.case_number,
                            court_code: candidate.court_code,
                            court_name: candidate.court_name,
                            case_title: candidate.case_title,
                            party_names: candidate.party_names,
                            current_status: candidate.current_status,
                            current_stage: candidate.current_stage,
                            next_hearing_on: candidate.next_hearing_on,
                            matter_id: bookmark.matter_id,
                            notification_enabled: bookmark.notification_enabled,
                            metadata: {},
                          });
                        }
                      }}
                      onToggleNotifications={() =>
                        updateMutation.mutate({
                          bookmarkId: bookmark.id,
                          input: {
                            notification_enabled: !bookmark.notification_enabled,
                          },
                        })
                      }
                      onArchive={() => setDeletingBookmark(bookmark)}
                    />
                  ))}
                </div>
                {deletingBookmark ? (
                  <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                      if (!open) setDeletingBookmark(null);
                    }}
                    title={`Delete the bookmark "${deletingBookmark.name || deletingBookmark.tracked_case.case_title}"?`}
                    description="CaseOps stops tracking this case for you and sends no more updates about it. The matter and its hearings are not changed. To track it again, search for the case and bookmark it."
                    confirmLabel="Delete bookmark"
                    pendingLabel="Deleting…"
                    onConfirm={() =>
                      updateMutation.mutateAsync({
                        bookmarkId: deletingBookmark.id,
                        input: { is_archived: true },
                      })
                    }
                    errorFallback="Could not delete the bookmark."
                    testId="case-tracking-bookmark-delete-dialog"
                  />
                ) : null}
                {bookmarks.isFetchNextPageError ? (
                  <p role="alert" className="text-sm text-[var(--color-danger)]">
                    {apiErrorMessage(bookmarks.error, "Could not load more bookmarks. Try again.")}
                  </p>
                ) : null}
                {bookmarks.hasNextPage ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="self-start"
                    disabled={bookmarks.isFetchingNextPage || bookmarkSearchPending}
                    onClick={() => void bookmarks.fetchNextPage()}
                    data-testid="case-tracking-bookmark-load-more"
                  >
                    {bookmarks.isFetchingNextPage ? "Loading bookmarks..." : "Load more bookmarks"}
                  </Button>
                ) : null}
              </>
            ) : bookmarkQuery || bookmarkSearch.trim() ? (
              bookmarkSearchPending ? null : (
                <div
                  className="flex flex-col items-start gap-2 rounded-md border border-[var(--color-line)] p-3"
                  data-testid="case-tracking-bookmark-search-empty"
                >
                  <p className="text-sm text-[var(--color-ink)]">
                    No bookmarks match &quot;{bookmarkQuery}&quot;.
                  </p>
                  <p className="text-xs text-[var(--color-mute)]">
                    Search covers the Matter code, CNR, case number, case title, bookmark name and
                    parties of every bookmark you track.
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setBookmarkSearch("")}>
                    Clear search
                  </Button>
                </div>
              )
            ) : (
              <EmptyState
                title="No tracked cases yet"
                description="Search by CNR or case number and bookmark a result."
              />
            )}
          </CardContent>
        </Card>

        <Card data-testid="case-tracking-updates">
          <CardHeader>
            <CardTitle>Updates</CardTitle>
            <CardDescription>
              Orders, judgments, hearing changes, and status changes detected by polling.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!selectedBookmarkId ? (
              <p className="text-sm text-[var(--color-mute)]">
                Select a bookmark to view updates.
              </p>
            ) : (
              <>
                <BulkOrderImportBar bookmarkId={selectedBookmarkId} />
                {updates.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : updates.data?.updates.length ? (
                  <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]">
                    {updates.data.updates.map((update) => (
                      <UpdateRow key={update.id} update={update} />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--color-mute)]">
                    No updates detected for this bookmark yet.
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {!configured ? (
        <Card data-testid="case-tracking-disabled">
          <CardHeader>
            <CardTitle>Provider configuration required</CardTitle>
            <CardDescription>
              {status.data?.reason ??
                "Enable case tracking and configure the provider token to search court cases."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Badge tone="neutral">No provider calls made</Badge>
          </CardContent>
        </Card>
      ) : null}

      {status.data?.scheduled_sync_eligible !== undefined ? (
        <section aria-label="Scheduled hearing updates" className="space-y-2 border-y border-[var(--color-line)] py-3">
          <p className="text-sm font-medium">
            Scheduled hearing updates: {status.data.scheduled_sync_local_time}{status.data.scheduled_sync_window_end_local_time ? `-${status.data.scheduled_sync_window_end_local_time}` : ""} ({status.data.scheduled_sync_timezone})
          </p>
          <p className="text-sm text-[var(--color-ink-2)]">
            {status.data.scheduled_sync_eligible
              ? "Eligible for scheduled updates from uniquely matched court records."
              : status.data.scheduled_sync_disabled_reason === "configured_test_tenant" || status.data.scheduled_sync_disabled_reason === "synthetic_test_tenant"
                ? "Scheduled paid updates are excluded for this test workspace. Human-initiated search and refresh remain available within the workspace budget."
                : "Scheduled updates are unavailable until the provider is enabled and configured."}
          </p>
          <p className="text-xs text-[var(--color-mute)]">
            Provider health and refresh costs are in{" "}
            <Link
              href="/app/admin/provider-operations"
              data-testid="case-tracking-provider-ops-link"
              className="font-medium text-[var(--color-brand-700)] underline-offset-4 hover:underline"
            >
              Settings → Provider health &amp; costs
            </Link>
            .
          </p>
        </section>
      ) : null}

      <AssistedOfficialCaptureCard matterId={matterId} />
    </div>
  );
}

function SearchResultRow({
  result,
  busy,
  matterContext,
  scopeMatterId,
  linked,
  onLink,
  onBookmark,
}: {
  result: MatterAwareSearchResult;
  busy: boolean;
  matterContext: boolean;
  scopeMatterId: string | null;
  linked: boolean;
  onLink?: () => void;
  onBookmark: () => void;
}) {
  // Server-owned: visible Matters that already record this case's CNR. The
  // scoped Matter itself is represented by the linked / link states above.
  // Optional on the wire: a result from an older response carries no context.
  const existing = (result.existing_matters ?? []).filter((matter) => matter.matter_id !== scopeMatterId);
  return (
    <div className="flex flex-col gap-3 p-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <CaseSummary
          title={result.case_title}
          court={result.court_name}
          status={result.current_status}
          stage={result.current_stage}
          nextHearing={result.next_hearing_on}
        />
        <p className="mt-1 text-xs text-[var(--color-mute)]">{result.cnr_number ?? result.case_number}</p>
        {existing.length ? (
          <ul aria-label="Existing matters for this case" className="mt-2 flex flex-col gap-1 text-xs">
            {existing.map((matter) => (
              <li key={matter.matter_id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[var(--color-mute)]">Existing matter:</span>
                <span className="font-medium">{matter.matter_code ? `${matter.matter_code} - ` : ""}{matter.title}</span>
                <Link
                  href={`/app/matters/${matter.matter_id}`}
                  className="font-medium text-[var(--color-brand-600)] hover:underline"
                  data-testid={`existing-matter-open-${matter.matter_id}`}
                >
                  Open matter
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {linked ? (
        <p role="status" className="text-sm font-medium" data-testid="matter-search-linked">Linked to this Matter</p>
      ) : onLink ? (
        <Button type="button" variant="secondary" onClick={onLink} disabled={busy} data-testid="matter-search-link-submit">
          <Link2 className="h-4 w-4" aria-hidden />
          Link to matter
        </Button>
      ) : matterContext ? (
        <p className="text-xs text-[var(--color-mute)]" data-testid="matter-search-unmatched">Does not match this Matter</p>
      ) : (
        <Button type="button" variant="secondary" onClick={onBookmark} disabled={busy}>
          <Bookmark className="h-4 w-4" aria-hidden />
          Bookmark
        </Button>
      )}
    </div>
  );
}

function BookmarkRow({
  bookmark,
  selected,
  configured,
  busy,
  lookup,
  onSelect,
  onRefresh,
  onFindCase,
  onConfirmCandidate,
  onToggleNotifications,
  onArchive,
}: {
  bookmark: CaseTrackingBookmarkRecord;
  selected: boolean;
  configured: boolean;
  busy: boolean;
  lookup: BookmarkLookupState | null;
  onSelect: () => void;
  onRefresh: () => void;
  onFindCase: () => void;
  onConfirmCandidate: (candidate: MatterAwareSearchResult) => void;
  onToggleNotifications: () => void;
  onArchive: () => void;
}) {
  const tracking = bookmark.tracked_case;
  const refreshDisabled = busy || !tracking.manual_refresh_allowed;
  const checkedAt = tracking.last_provider_successful_at ?? tracking.last_provider_checked_at;
  const isHealthyAndFresh =
    tracking.provider_health === "healthy" && tracking.freshness_status === "fresh";
  const metadataCanSearch =
    Boolean(tracking.can_search_with_available_details) ||
    tracking.metadata?.can_search_with_available_details === true;
  const hasAvailableDetails = Boolean(buildBookmarkSearchInput(bookmark));
  const isReadyToSearch =
    !tracking.manual_refresh_allowed &&
    !checkedAt &&
    !tracking.last_error &&
    tracking.provider_health !== "unhealthy" &&
    tracking.provider_health !== "disabled" &&
    tracking.provider_health !== "quarantined" &&
    (metadataCanSearch ||
      (hasAvailableDetails && Boolean(tracking.manual_refresh_disabled_reason)));
  const statusTone = isHealthyAndFresh
    ? "success"
    : isReadyToSearch
      ? "neutral"
      : "warning";
  const statusLabel = isHealthyAndFresh
    ? "Up to date"
    : isReadyToSearch
      ? "Ready to search"
      : tracking.provider_health === "healthy" && !checkedAt
        ? "Not checked yet"
        : "Needs update";
  const checkedSummary = checkedAt
    ? `${isHealthyAndFresh ? "Checked" : "Last checked"} ${formatLegalDate(checkedAt)}`
    : tracking.last_provider_attempted_at
      ? `Last tried ${formatLegalDate(tracking.last_provider_attempted_at)}`
      : null;
  const title = bookmark.name || bookmark.tracked_case.case_title;
  // A bookmark linked from a Matter is named after its code: show it once.
  const matterCode = bookmark.matter_code && bookmark.matter_code !== title ? bookmark.matter_code : null;
  const lookupBusy = lookup?.status === "searching";
  return (
    <div
      className="space-y-2.5 p-3"
      data-testid={`case-tracking-bookmark-${bookmark.id}`}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <button type="button" className="min-w-0 text-left" onClick={onSelect}>
          <CaseSummary
            title={title}
            court={bookmark.tracked_case.court_name}
            status={bookmark.tracked_case.current_status}
            stage={bookmark.tracked_case.current_stage}
            nextHearing={bookmark.tracked_case.next_hearing_on}
          />
          {matterCode || tracking.cnr_number || tracking.case_number ? (
            <p className="mt-1 flex flex-wrap gap-x-3 tabular-nums text-xs text-[var(--color-ink-2)]">
              {matterCode ? (
                <span data-testid="case-tracking-bookmark-matter-code">{matterCode}</span>
              ) : null}
              {tracking.cnr_number ? <span>{tracking.cnr_number}</span> : null}
              {tracking.case_number ? <span>{tracking.case_number}</span> : null}
            </p>
          ) : null}
        </button>
        <div className="flex w-full min-w-0 flex-wrap gap-2 md:w-auto">
          {configured && isReadyToSearch ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onFindCase}
              disabled={busy || lookupBusy}
              data-testid={`case-tracking-bookmark-find-${bookmark.id}`}
            >
              <Search className="h-4 w-4" aria-hidden />
              {lookupBusy ? "Searching…" : "Find matching case"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={refreshDisabled}
            title={tracking.manual_refresh_disabled_reason ?? undefined}
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
            Refresh
          </Button>
          <IconButton
            label={bookmark.notification_enabled ? "Disable notifications" : "Enable notifications"}
            type="button"
            variant="ghost"
            size="sm"
            onClick={onToggleNotifications}
            disabled={busy}
          >
            {bookmark.notification_enabled ? (
              <Bell className="h-4 w-4" aria-hidden />
            ) : (
              <BellOff className="h-4 w-4" aria-hidden />
            )}
          </IconButton>
          <IconButton
            label="Delete bookmark"
            type="button"
            variant="ghost"
            size="sm"
            onClick={onArchive}
            disabled={busy}
            data-testid="case-tracking-bookmark-delete"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
          </IconButton>
        </div>
      </div>
      <p
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-[var(--color-mute)]"
        data-testid="case-tracking-status-line"
      >
        <span className={selected ? "font-semibold text-[var(--color-brand-700)]" : "font-semibold text-[var(--color-ink-2)]"}>
          {bookmark.update_count} {bookmark.update_count === 1 ? "update" : "updates"}
        </span>
        <span aria-hidden>·</span>
        <span className={`inline-flex items-center gap-1.5 ${STATUS_TEXT[statusTone]}`}>
          <StatusMarker tone={statusTone} />
          {statusLabel}
        </span>
        {checkedSummary ? (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{checkedSummary}</span>
          </>
        ) : null}
      </p>
      {isReadyToSearch ? (
        <p className="text-[13px] text-[var(--color-mute)]" role="status">
          Use Find matching case to search eCourts with the details already on file and confirm a match before refreshing.
        </p>
      ) : tracking.last_error || tracking.manual_refresh_disabled_reason ? (
        <p className="flex items-start gap-1.5 text-[13px] text-[var(--color-warning-700)]" role="status">
          <StatusMarker tone="warning" className="mt-1.5" />
          <span>
            {tracking.last_error ?? tracking.manual_refresh_disabled_reason} Evidence remains available;
            use manual docketing while court sync is unavailable.
          </span>
        </p>
      ) : null}
      {lookup ? (
        <div
          className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)]/40 p-2.5 text-xs"
          data-testid={`case-tracking-bookmark-lookup-${bookmark.id}`}
        >
          {lookup.status === "searching" ? (
            <p className="text-[var(--color-mute)]">Searching eCourts with available case details…</p>
          ) : lookup.status === "error" ? (
            <p role="alert" className="text-[var(--color-danger)]">
              {lookup.error}
            </p>
          ) : lookup.status === "empty" ? (
            <p
              role="status"
              className="text-[var(--color-mute)]"
              data-testid={`case-tracking-bookmark-no-match-${bookmark.id}`}
            >
              No matching case found.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="font-medium text-[var(--color-ink)]">
                Matching cases ({lookup.results.length}) — review and confirm one to track:
              </p>
              <div className="divide-y divide-[var(--color-line)] rounded border border-[var(--color-line)] bg-white">
                {lookup.results.map((candidate, idx) => (
                  <div
                    key={`${candidate.provider}:${candidate.cnr_number ?? candidate.case_number ?? idx}`}
                    className="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center sm:justify-between"
                    data-testid={`case-tracking-bookmark-candidate-${bookmark.id}-${idx}`}
                  >
                    <div className="min-w-0">
                      <CaseSummary
                        title={candidate.case_title}
                        court={candidate.court_name}
                        status={candidate.current_status}
                        stage={candidate.current_stage}
                        nextHearing={candidate.next_hearing_on}
                      />
                      <p className="mt-0.5 text-xs text-[var(--color-mute)]">
                        {candidate.cnr_number ?? candidate.case_number ?? "Candidate case"}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => onConfirmCandidate(candidate)}
                      data-testid={`case-tracking-bookmark-confirm-${bookmark.id}-${idx}`}
                    >
                      <Link2 className="h-3.5 w-3.5" aria-hidden />
                      {candidate.link_token && bookmark.matter_id ? "Link case" : "Track case"}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function UpdateRow({ update }: { update: CaseTrackingUpdateRecord }) {
  // An authenticated /api/ path or an absolute web address; a bare reference is never a link.
  const sourceHref = apiOrExternalHref(update.source_url);
  return (
    <div
      className="space-y-2 p-3"
      data-testid={`case-tracking-update-${update.id}`}
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-sm font-medium text-[var(--color-ink)]">{update.title}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge tone="brand">{enumLabel(update.update_type)}</Badge>
            <Badge tone="neutral">AI summary for lawyer review</Badge>
          </div>
        </div>
        {sourceHref ? (
          <a
            href={sourceHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-600)] hover:underline"
          >
            Source
            <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        ) : null}
      </div>
      {update.summary ? (
        <p className="text-xs text-[var(--color-ink-2)]">{update.summary}</p>
      ) : null}
      <p className="text-xs text-[var(--color-mute)]">
        {formatLegalDateTime(update.order_date ?? update.hearing_date ?? update.created_at)}
      </p>
    </div>
  );
}

function CaseSummary({
  title,
  court,
  status,
  stage,
  nextHearing,
}: {
  title: string;
  court: string | null;
  status: string | null;
  stage: string | null;
  nextHearing: string | null;
}) {
  return (
    <div className="min-w-0">
      {/* The full title (often the Matter Code) stays readable when truncated. */}
      <p className="truncate text-sm font-medium text-[var(--color-ink)]" title={title}>{title}</p>
      <p className="text-xs text-[var(--color-mute)]">
        {[court, status, stage].filter(Boolean).join(" / ") || "Provider-normalized case"}
      </p>
      {nextHearing ? (
        <p className="text-xs text-[var(--color-ink-2)]">Next hearing: {formatLegalDate(nextHearing)}</p>
      ) : null}
    </div>
  );
}
