"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronRight,
  FileCheck2,
  FileText,
  Globe,
  LibraryBig,
  Loader2,
  RefreshCw,
  Scale,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { ResearchViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { SourceAction } from "@/components/app/SourceAction";
import { CitationTreatmentBadge } from "@/components/research/CitationTreatmentBadge";
import { ResearchAnswerPanel } from "@/components/research/ResearchAnswerPanel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { ApiError, apiErrorMessage } from "@/lib/api/config";
import {
  type AuthoritySearchResultWithSignal,
  CORPUS_LANGUAGE_OPTIONS,
  corpusLanguageLabel,
} from "@/lib/api/citation-treatments";
import {
  type AuthorityDocumentType,
  type AuthorityForumLevel,
  type AuthoritySearchFacets,
  type AuthoritySearchMode,
  type AuthoritySearchOutcome,
  type AuthoritySearchPartyRole,
  type AuthoritySearchResult,
  type IndianKanoonSearchResult,
  type IndianKanoonReadiness,
  createAuthorityResearchReport,
  createAuthorityAnnotation,
  fetchIndianKanoonReadiness,
  searchAuthorities,
  searchIndianKanoon,
} from "@/lib/api/endpoints";
import {
  fetchJudgmentCrawlerSources,
  syncJudgmentCrawlers,
  type JudgmentCrawlerSyncResponse,
} from "@/lib/api/judgment-crawlers";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, enumLabel, FORUM_LEVEL_LABELS } from "@/lib/display-labels";
import { detectResearchQueryMode } from "@/lib/research-query-mode";
import { authorityViewerHref, internalAppHref } from "@/lib/safe-href";

type ForumFilter = "any" | AuthorityForumLevel;
type DocTypeFilter = "any" | AuthorityDocumentType;
type ResearchSource = "caseops_corpus" | "indian_kanoon";
type SearchCriteria = {
  query: string;
  forumLevel: ForumFilter;
  courtName: string;
  documentType: DocTypeFilter;
  actSection: string;
  decisionYearFrom: string;
  decisionYearTo: string;
  partyRole: AuthoritySearchPartyRole;
  outcomeLabel: string;
  language: string;
  includeShort: boolean;
  searchMode: AuthoritySearchMode;
};

const OUTCOME_FILTER_OPTIONS = [
  "Allowed",
  "Dismissed",
  "Partly Allowed",
  "Disposed",
  "Penalty Imposed",
  "Settled",
  "Remanded",
] as const;

export default function ResearchPage() {
  const queryClient = useQueryClient();
  const canSearch = useCapability("authorities:search");
  const canAnnotate = useCapability("authorities:annotate");
  const canIngest = useCapability("authorities:ingest");
  const searchParams = useSearchParams();
  const initialUrl = parseResearchUrlState(searchParams);
  const initialQuery = initialUrl.query;
  const contextMatterId = searchParams?.get("matter")?.trim() || null;
  const fromParam = searchParams?.get("from")?.trim() || null;
  const safeFromHref = internalAppHref(fromParam);
  const backToMatterHref = contextMatterId
    ? safeFromHref && /^\/app\/matters\/[^/]+/.test(safeFromHref)
      ? safeFromHref
      : `/app/matters/${encodeURIComponent(contextMatterId)}`
    : null;
  // Authority search stays the default so existing links and controls keep
  // their place; ?tab=answer, ?mode=answer, ?answer=<id>, or a matter launch opens the research answer.
  const [tool, setTool] = useState<"answer" | "search">(
    initialUrl.isAnswerUrl ||
      (Boolean(contextMatterId) && !initialUrl.hasExplicitSearchMode)
      ? "answer"
      : "search",
  );
  const [activeAnswerId, setActiveAnswerId] = useState<string | null>(
    initialUrl.answerId,
  );
  const previousUrlSignature = useRef(initialUrl.signature);
  const lastCommittedSignature = useRef(initialUrl.signature);
  const [query, setQuery] = useState(initialUrl.query);
  const [queryValidationError, setQueryValidationError] = useState<string | null>(
    null,
  );
  const [forumLevel, setForumLevel] = useState<ForumFilter>(
    initialUrl.forumLevel,
  );
  const [courtName, setCourtName] = useState(initialUrl.courtName);
  const [documentType, setDocumentType] = useState<DocTypeFilter>(
    initialUrl.documentType,
  );
  const [actSection, setActSection] = useState(initialUrl.actSection);
  const [decisionYearFrom, setDecisionYearFrom] = useState(
    initialUrl.decisionYearFrom,
  );
  const [decisionYearTo, setDecisionYearTo] = useState(
    initialUrl.decisionYearTo,
  );
  const [partyRole, setPartyRole] = useState<AuthoritySearchPartyRole>(
    initialUrl.partyRole,
  );
  const [outcomeLabel, setOutcomeLabel] = useState(initialUrl.outcomeLabel);
  const [crawlersOpen, setCrawlersOpen] = useState(false);
  const [lastCrawlerSync, setLastCrawlerSync] =
    useState<JudgmentCrawlerSyncResponse | null>(null);
  const [searchMode, setSearchMode] =
    useState<AuthoritySearchMode>(initialUrl.mode);
  // R8: auto-detect citations, "X v. Y" party disputes, and statutory references
  // unless the lawyer or URL explicitly pins a search mode.
  const [modePinned, setModePinned] = useState<boolean>(
    initialUrl.hasExplicitSearchMode,
  );
  const [researchSource, setResearchSource] =
    useState<ResearchSource>("caseops_corpus");
  // PG-110 + BUG-087: language filter supporting English, All languages,
  // and all individual Indian languages in the CaseOps corpus.
  const PAGE_SIZE = 10;
  const [language, setLanguage] = useState<string>(initialUrl.language);
  // Judgments and orders under 3,000 characters are kept but left out of a
  // search unless the lawyer asks for them (owner decision D3, 8 Dec 2026).
  const [includeShort, setIncludeShort] = useState(initialUrl.includeShort);
  const [page, setPage] = useState(initialUrl.page);
  const [searchCriteria, setSearchCriteria] = useState<SearchCriteria | null>(
    initialUrl.criteria,
  );

  // Persist committed CaseOps corpus criteria + page to the URL (BUG-02) so
  // both browser Back and the viewer's "Back to research" link restore the
  // exact query, mode, filters, and results. Never encodes paid provider state.
  const syncCommittedCorpusUrl = (
    nextCriteria: SearchCriteria | null,
    nextPage: number,
  ) => {
    const nextHref = buildResearchSearchHref(nextCriteria, nextPage, {
      matter: contextMatterId,
      from: fromParam,
    });
    const nextParams = new URLSearchParams(nextHref.split("?")[1] ?? "");
    lastCommittedSignature.current = parseResearchUrlState(nextParams).signature;
    if (typeof window !== "undefined") {
      const qs = nextParams.toString();
      const basePath = window.location.pathname || "/app/research";
      window.history.replaceState(
        null,
        "",
        qs ? `${basePath}?${qs}` : basePath,
      );
    }
  };

  const syncAnswerUrl = (nextAnswerId: string | null) => {
    setActiveAnswerId(nextAnswerId);
    if (typeof window !== "undefined") {
      const nextParams = new URLSearchParams(window.location.search);
      nextParams.set("mode", "answer");
      if (nextAnswerId) {
        nextParams.set("answer", nextAnswerId);
      } else {
        nextParams.delete("answer");
      }
      if (contextMatterId) nextParams.set("matter", contextMatterId);
      if (fromParam) nextParams.set("from", fromParam);
      lastCommittedSignature.current =
        parseResearchUrlState(nextParams).signature;
      const qs = nextParams.toString();
      const basePath = window.location.pathname || "/app/research";
      window.history.replaceState(
        null,
        "",
        qs ? `${basePath}?${qs}` : basePath,
      );
    }
  };

  // Both retained assistant links and topbar links target the free corpus.
  // Filter edits remain staged until submit unless the URL criteria change.
  useEffect(() => {
    const nextUrl = parseResearchUrlState(searchParams);
    if (previousUrlSignature.current === nextUrl.signature) {
      return;
    }
    previousUrlSignature.current = nextUrl.signature;
    if (lastCommittedSignature.current === nextUrl.signature) {
      return;
    }
    lastCommittedSignature.current = nextUrl.signature;
    if (nextUrl.isAnswerUrl) {
      setTool("answer");
      setActiveAnswerId(nextUrl.answerId);
    } else {
      setActiveAnswerId(null);
      if (nextUrl.criteria) {
        setTool("search");
      }
    }
    setResearchSource("caseops_corpus");
    setQuery(nextUrl.query);
    setQueryValidationError(null);
    setSearchMode(nextUrl.mode);
    setModePinned(nextUrl.hasExplicitSearchMode);
    setForumLevel(nextUrl.forumLevel);
    setCourtName(nextUrl.courtName);
    setDocumentType(nextUrl.documentType);
    setActSection(nextUrl.actSection);
    setDecisionYearFrom(nextUrl.decisionYearFrom);
    setDecisionYearTo(nextUrl.decisionYearTo);
    setPartyRole(nextUrl.partyRole);
    setOutcomeLabel(nextUrl.outcomeLabel);
    setLanguage(nextUrl.language);
    setIncludeShort(nextUrl.includeShort);
    setPage(nextUrl.page);
    setSearchCriteria(nextUrl.criteria);
  }, [searchParams]);
  const [savedAuthorityIds, setSavedAuthorityIds] = useState<Set<string>>(
    () => new Set(),
  );

  const searchQuery = useQuery({
    queryKey: [
      "authorities",
      "search",
      {
        criteria: searchCriteria,
        page,
      },
    ],
    staleTime: 5 * 60_000,
    queryFn: () => {
      if (!searchCriteria) {
        throw new Error(
          "Search criteria are required before authority search.",
        );
      }
      const trimmedActSection = searchCriteria.actSection.trim();
      const parsedFrom = parseYearString(searchCriteria.decisionYearFrom);
      const parsedTo = parseYearString(searchCriteria.decisionYearTo);
      const trimmedOutcome = searchCriteria.outcomeLabel.trim();
      return searchAuthorities({
        query: searchCriteria.query,
        mode: searchCriteria.searchMode,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        language: searchCriteria.language,
        includeShort: searchCriteria.includeShort,
        forumLevel:
          searchCriteria.forumLevel === "any"
            ? null
            : searchCriteria.forumLevel,
        courtName: searchCriteria.courtName.trim() || null,
        documentType:
          searchCriteria.documentType === "any"
            ? null
            : searchCriteria.documentType,
        ...(trimmedActSection && searchCriteria.searchMode !== "act_section"
          ? { actSection: trimmedActSection }
          : {}),
        ...(parsedFrom !== null ? { decisionYearFrom: parsedFrom } : {}),
        ...(parsedTo !== null ? { decisionYearTo: parsedTo } : {}),
        ...(searchCriteria.partyRole !== "any"
          ? { partyRole: searchCriteria.partyRole }
          : {}),
        ...(trimmedOutcome ? { outcomeLabel: trimmedOutcome } : {}),
      });
    },
    enabled:
      canSearch &&
      tool === "search" &&
      researchSource === "caseops_corpus" &&
      Boolean(
        searchCriteria &&
          (searchCriteria.query.trim().length >= 2 ||
            (searchCriteria.searchMode === "court" &&
              searchCriteria.courtName.trim().length >= 2)),
      ),
  });

  const crawlerSourcesQuery = useQuery({
    queryKey: ["authorities", "crawlers", "sources"],
    queryFn: ({ signal }) => fetchJudgmentCrawlerSources({ signal }),
    staleTime: 60_000,
    enabled: canSearch && tool === "search" && crawlersOpen,
  });

  const crawlerSyncMutation = useMutation({
    mutationFn: (sources?: string[] | null) =>
      syncJudgmentCrawlers({
        sources: sources ?? null,
        maxPerSource: 3,
        maxPages: 1,
        forceRefresh: false,
        embedDocuments: true,
        allowOcr: false,
      }),
    onSuccess: (summary) => {
      setLastCrawlerSync(summary);
      queryClient.invalidateQueries({
        queryKey: ["authorities", "crawlers", "sources"],
      });
      queryClient.invalidateQueries({
        queryKey: ["authorities", "coverage"],
      });
      queryClient.invalidateQueries({
        queryKey: ["authorities", "stats"],
      });
      const deferredSuffix =
        summary.total_deferred_ocr > 0
          ? ` (${summary.total_deferred_ocr} scanned PDF(s) queued for nightly OCR)`
          : "";
      toast.success(
        summary.total_ingested > 0
          ? `Indexed ${summary.total_ingested} new official order(s) (${summary.total_chunks_created} chunks)${deferredSuffix}.`
          : `Checked ${summary.total_discovered} official order(s); all already indexed${deferredSuffix}.`,
      );
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not sync official judgment portals."),
      );
    },
  });

  const licensedReadinessQuery = useQuery({
    queryKey: ["authorities", "providers", "indian-kanoon", "readiness"],
    queryFn: fetchIndianKanoonReadiness,
    enabled: canSearch && tool === "search" && researchSource === "indian_kanoon",
  });

  const licensedSearchQuery = useQuery({
    queryKey: [
      "authorities",
      "providers",
      "indian-kanoon",
      "search",
      searchCriteria?.query,
    ],
    queryFn: () => {
      if (!searchCriteria) {
        throw new Error("Search criteria are required before provider search.");
      }
      return searchIndianKanoon({
        query: searchCriteria.query,
        maxResults: 20,
      });
    },
    staleTime: 5 * 60_000,
    retry: 0,
    enabled:
      canSearch &&
      tool === "search" &&
      researchSource === "indian_kanoon" &&
      licensedReadinessQuery.data?.external_calls_enabled === true &&
      (searchCriteria?.query.trim().length ?? 0) >= 2,
  });

  const saveMutation = useMutation({
    mutationFn: (input: AuthoritySearchResult) =>
      createAuthorityAnnotation({
        authorityId: input.authority_document_id,
        kind: "flag",
        title: searchCriteria?.query
          ? `Research: ${searchCriteria.query.slice(0, 200)}`
          : input.title.slice(0, 200),
        body: input.snippet.slice(0, 2000),
      }),
    onSuccess: (_result, input) => {
      setSavedAuthorityIds((prev) => {
        const next = new Set(prev);
        next.add(input.authority_document_id);
        return next;
      });
      toast.success("Saved to your research notebook");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save that authority."));
    },
  });

  const reportMutation = useMutation({
    mutationFn: () => {
      if (!searchCriteria || results.length === 0) {
        throw new Error("Run a search with results before saving a report.");
      }
      return createAuthorityResearchReport({
        name: `Research: ${searchCriteria.query.slice(0, 160)}`,
        query: searchCriteria.query,
        mode: searchCriteria.searchMode,
        resultIds: results.map((result) => result.authority_document_id),
        criteria: {
          forum_level: searchCriteria.forumLevel,
          court_name: searchCriteria.courtName || null,
          document_type: searchCriteria.documentType,
          language: searchCriteria.language,
          include_short: searchCriteria.includeShort,
          offset: page * PAGE_SIZE,
        },
      });
    },
    onSuccess: () =>
      toast.success("Research report saved as an immutable snapshot"),
    onError: (error) =>
      toast.error(
        apiErrorMessage(error, "Could not save this research report."),
      ),
  });

  const detectedQueryMode = detectResearchQueryMode(query);
  const effectiveSearchMode: AuthoritySearchMode =
    researchSource === "caseops_corpus" && !modePinned
      ? detectedQueryMode.mode
      : searchMode;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    const trimmedCourt = courtName.trim();
    const allowsCourtOnly =
      researchSource === "caseops_corpus" &&
      effectiveSearchMode === "court" &&
      trimmedCourt.length >= 2;
    if (
      researchSource === "caseops_corpus" &&
      effectiveSearchMode === "contextual" &&
      trimmed.length === 0
    ) {
      setQueryValidationError(
        "Context is required. Please enter a description of the legal issue.",
      );
      return;
    }
    if (!allowsCourtOnly && trimmed.length < 2) {
      const message =
        effectiveSearchMode === "contextual"
          ? "Context is required. Please enter a description of the legal issue."
          : "Type at least two characters to search.";
      setQueryValidationError(message);
      toast.error(message);
      return;
    }
    const parsedFrom = parseYearString(decisionYearFrom);
    const parsedTo = parseYearString(decisionYearTo);
    if (decisionYearFrom.trim() && parsedFrom === null) {
      setQueryValidationError("Enter a valid 4-digit start year (1947–2100).");
      return;
    }
    if (decisionYearTo.trim() && parsedTo === null) {
      setQueryValidationError("Enter a valid 4-digit end year (1947–2100).");
      return;
    }
    if (parsedFrom !== null && parsedTo !== null && parsedFrom > parsedTo) {
      setQueryValidationError("Start year cannot be greater than end year.");
      return;
    }
    setQueryValidationError(null);
    setPage(0); // PG-110: reset pagination on a new query
    const nextCriteria: SearchCriteria = {
      query: trimmed,
      forumLevel,
      courtName: trimmedCourt,
      documentType,
      actSection: actSection.trim(),
      decisionYearFrom: parsedFrom !== null ? String(parsedFrom) : "",
      decisionYearTo: parsedTo !== null ? String(parsedTo) : "",
      partyRole,
      outcomeLabel: outcomeLabel.trim(),
      language,
      includeShort,
      searchMode: effectiveSearchMode,
    };
    setSearchCriteria(nextCriteria);
    if (researchSource === "caseops_corpus") {
      syncCommittedCorpusUrl(nextCriteria, 0);
    }
  };

  const applyFacetPatch = (patch: Partial<SearchCriteria>) => {
    if (!searchCriteria) return;
    const nextCriteria: SearchCriteria = {
      ...searchCriteria,
      ...patch,
    };
    setForumLevel(nextCriteria.forumLevel);
    setCourtName(nextCriteria.courtName);
    setDocumentType(nextCriteria.documentType);
    setDecisionYearFrom(nextCriteria.decisionYearFrom);
    setDecisionYearTo(nextCriteria.decisionYearTo);
    setPartyRole(nextCriteria.partyRole);
    setOutcomeLabel(nextCriteria.outcomeLabel);
    setPage(0);
    setSearchCriteria(nextCriteria);
    if (researchSource === "caseops_corpus") {
      syncCommittedCorpusUrl(nextCriteria, 0);
    }
  };

  const currentResearchHref =
    researchSource === "caseops_corpus"
      ? buildResearchSearchHref(searchCriteria, page, {
          matter: contextMatterId,
        })
      : "/app/research";

  const results = searchQuery.data?.results ?? [];
  const visibleResults = results.filter(
    (result) => !isUnreadableAuthorityResult(result),
  );
  const contextualPlan = searchQuery.data?.contextual_plan ?? null;
  const coverageNotice = searchQuery.data?.coverage_notice ?? null;
  const searchOutcome = searchQuery.data?.outcome ?? null;
  const corpusCoverage = searchQuery.data?.corpus_coverage ?? null;
  const searchFacets: AuthoritySearchFacets | null =
    searchQuery.data?.facets ?? null;
  const hasAnyFacets = Boolean(
    searchFacets &&
      (searchFacets.by_forum.length > 0 ||
        searchFacets.by_court.length > 0 ||
        searchFacets.by_year.length > 0 ||
        searchFacets.by_document_type.length > 0 ||
        searchFacets.by_outcome.length > 0),
  );
  const totalAfterFilter = searchQuery.data?.total_after_filter ?? 0;
  const hasSearched = Boolean(
    searchCriteria &&
      (searchCriteria.query.trim().length >= 2 ||
        (searchCriteria.searchMode === "court" &&
          searchCriteria.courtName.trim().length >= 2)),
  );
  const unreadableOnlyResults =
    results.length > 0 && visibleResults.length === 0;
  const hasNextPage = (page + 1) * PAGE_SIZE < totalAfterFilter;
  const hasPrevPage = page > 0;
  const licensedReady =
    licensedReadinessQuery.data?.external_calls_enabled === true;
  const activeSearchFetching =
    researchSource === "indian_kanoon"
      ? licensedSearchQuery.isFetching
      : searchQuery.isFetching;
  const canSubmitSearch =
    canSearch &&
    !activeSearchFetching &&
    (researchSource === "caseops_corpus" || licensedReady) &&
    (query.trim().length >= 2 ||
      (researchSource === "caseops_corpus" &&
        (effectiveSearchMode === "contextual" ||
          (effectiveSearchMode === "court" && courtName.trim().length >= 2))));

  const activeFilterCount =
    (researchSource === "indian_kanoon" ? 1 : 0) +
    (modePinned && searchMode !== "keyword" ? 1 : 0) +
    (forumLevel !== "any" ? 1 : 0) +
    (courtName.trim() ? 1 : 0) +
    (documentType !== "any" ? 1 : 0) +
    (effectiveSearchMode !== "act_section" && actSection.trim() ? 1 : 0) +
    (decisionYearFrom.trim() ? 1 : 0) +
    (decisionYearTo.trim() ? 1 : 0) +
    (partyRole !== "any" ? 1 : 0) +
    (outcomeLabel.trim() ? 1 : 0) +
    (language !== "en" ? 1 : 0) +
    (includeShort ? 1 : 0);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Research"
        description={
          corpusCoverage
            ? (corpusCoverage.forum_counts?.tribunal ?? 0) > 0
              ? `Searching ${corpusCoverage.document_count.toLocaleString()} judgments across SC + HCs + Tribunals & Regulators. Every result links to source.`
              : `Searching ${corpusCoverage.document_count.toLocaleString()} judgments across SC + HCs. Every result links to source.`
            : "Search judgments, statutes, and citations — every answer cited and traceable."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {backToMatterHref ? (
              <Link href={backToMatterHref}>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="research-back-to-matter"
                >
                  <ArrowLeft className="mr-1 h-3.5 w-3.5" aria-hidden />
                  Back to matter
                </Button>
              </Link>
            ) : null}
            <Link href="/app/litigation-search">
              <Button
                variant="outline"
                size="sm"
                data-testid="research-open-company-search"
              >
                Litigant lookup
              </Button>
            </Link>
            <Link href="/app/research/brief-analysis">
              <Button
                variant="outline"
                size="sm"
                data-testid="research-open-brief-analysis"
              >
                Brief analysis
              </Button>
            </Link>
            <Link href="/app/research/saved">
              <Button
                variant="outline"
                size="sm"
                data-testid="research-open-saved"
              >
                <Bookmark className="mr-1 h-3.5 w-3.5" />
                Saved research
              </Button>
            </Link>
          </div>
        }
      />
      <ResearchViews current="research" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white sm:w-auto"
          data-testid="research-tool-toggle"
        >
          {(
            [
              ["answer", "Answer"],
              ["search", "Authorities"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setTool(value);
                if (typeof window !== "undefined") {
                  const next = new URLSearchParams(window.location.search);
                  if (value === "answer") {
                    next.set("tab", "answer");
                    next.set("mode", "answer");
                    if (activeAnswerId) {
                      next.set("answer", activeAnswerId);
                    }
                  } else {
                    next.delete("tab");
                    next.delete("answer");
                    if (next.get("mode") === "answer") {
                      next.delete("mode");
                    }
                  }
                  if (contextMatterId) next.set("matter", contextMatterId);
                  if (fromParam) next.set("from", fromParam);
                  lastCommittedSignature.current =
                    parseResearchUrlState(next).signature;
                  const qs = next.toString();
                  window.history.replaceState(
                    null,
                    "",
                    qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
                  );
                }
              }}
              data-testid={`research-tool-${value}`}
              aria-pressed={tool === value}
              className={`min-w-0 flex-1 px-3 py-1.5 text-sm font-medium sm:flex-none ${
                tool === value ? "bg-[var(--color-ink)] text-white" : "text-[var(--color-ink-2)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tool === "search" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="lg:hidden"
            onClick={() => {
              const target = document.getElementById("research-filters");
              if (target) {
                target.scrollIntoView({ behavior: "smooth", block: "start" });
                target.focus({ preventScroll: true });
              }
            }}
            data-testid="research-filters-jump"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
            {activeFilterCount > 0 ? `Filters (${activeFilterCount})` : "Filters"}
          </Button>
        ) : null}
      </div>

      {tool === "answer" ? (
        <ResearchAnswerPanel
          key={contextMatterId ?? "workspace"}
          initialQuestion={initialQuery}
          contextMatterId={contextMatterId}
          backToMatterHref={backToMatterHref}
          initialAnswerId={activeAnswerId}
          onAnswerIdChange={syncAnswerUrl}
        />
      ) : (
        <>
          <form
            id="research-search-form"
            onSubmit={handleSubmit}
            className="flex flex-col gap-2.5 rounded-lg border border-[var(--color-line)] bg-white p-4"
          >
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <Search
                className="hidden h-4 w-4 shrink-0 text-[var(--color-mute)] sm:block"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  if (queryValidationError) setQueryValidationError(null);
                }}
                placeholder={
                  effectiveSearchMode === "contextual"
                    ? "Describe the facts, dispute, and legal issue (e.g. defective product refund refusal or termination without notice)"
                    : effectiveSearchMode === "exact_citation"
                      ? "AIR 1973 SC 1461, (1973) 4 SCC 225, or 2024 INSC 123"
                      : effectiveSearchMode === "party"
                        ? "Party name (e.g. Bachan Singh v. State of Punjab, Vishaka)"
                        : effectiveSearchMode === "court"
                          ? "Optional topic or leave blank to browse by Court name in Filters"
                          : effectiveSearchMode === "act_section"
                            ? "Indian Penal Code Section 302, Constitution of India Article 21, Section 138 NI Act"
                            : "Search case law, citations (AIR 1973 SC 1461), parties (X v. Y), or sections (Section 138 NI Act)"
                }
                aria-label="Research query"
                aria-invalid={Boolean(queryValidationError)}
                aria-describedby={
                  queryValidationError ? "research-query-error" : undefined
                }
                data-testid="research-query-input"
                className="min-w-0 flex-1"
              />
              <Button
                type="submit"
                size="sm"
                disabled={!canSubmitSearch}
                data-testid="research-query-submit"
                className="w-full sm:w-auto"
              >
                {activeSearchFetching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                    Searching…
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" aria-hidden /> Search
                  </>
                )}
              </Button>
            </div>
            {researchSource === "caseops_corpus" &&
            !modePinned &&
            detectedQueryMode.detected ? (
              <div
                className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute-2)]"
                data-testid="research-auto-mode-hint"
              >
                <span>
                  Recognised as{" "}
                  <strong className="font-medium text-[var(--color-ink)]">
                    {detectedQueryMode.label}
                  </strong>
                  .
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchMode("keyword");
                    setModePinned(true);
                  }}
                  data-testid="research-auto-mode-use-keyword"
                  className="font-medium text-[var(--color-brand-700)] underline underline-offset-2 hover:text-[var(--color-brand-600)]"
                >
                  Search as keyword instead
                </button>
              </div>
            ) : null}
            {researchSource === "indian_kanoon" ? (
              <div
                className={`rounded-md border px-3 py-2 text-xs ${
                  licensedReady
                    ? "border-[var(--color-success-600)]/30 bg-[var(--color-success-50)] text-[var(--color-success-700)]"
                    : "border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] text-[var(--color-warn-700)]"
                }`}
                data-testid="research-indian-kanoon-readiness"
              >
                {licensedReadinessQuery.isPending
                  ? "Checking licensed-source readiness…"
                  : licensedReady
                    ? "Powered by Indian Kanoon. Licensed access is active for this workspace."
                    : indianKanoonReadinessMessage(licensedReadinessQuery.data)}
              </div>
            ) : null}
            {queryValidationError ? (
              <p
                id="research-query-error"
                role="alert"
                data-testid="research-query-error"
                className="text-xs font-medium text-[var(--color-danger-600)]"
              >
                {queryValidationError}
              </p>
            ) : null}
          </form>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[264px_minmax(0,1fr)]">
            <aside
              id="research-filters"
              tabIndex={-1}
              aria-label="Research filters"
              data-testid="research-filters-panel"
              className="order-2 flex min-w-0 flex-col gap-4 rounded-lg border border-[var(--color-line)] bg-white p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] lg:order-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--color-ink)]">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                  Filters
                </span>
                {activeFilterCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setResearchSource("caseops_corpus");
                      setSearchMode("keyword");
                      setModePinned(false);
                      setForumLevel("any");
                      setCourtName("");
                      setDocumentType("any");
                      setActSection("");
                      setDecisionYearFrom("");
                      setDecisionYearTo("");
                      setPartyRole("any");
                      setOutcomeLabel("");
                      setLanguage("en");
                      setIncludeShort(false);
                      setQueryValidationError(null);
                    }}
                    data-testid="research-filters-reset"
                    className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                  >
                    Reset
                  </button>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <Label className="text-xs text-[var(--color-mute-2)]">
                  Source
                </Label>
                <div
                  className="grid grid-cols-2 rounded-md border border-[var(--color-line)] bg-white"
                  data-testid="research-source-toggle"
                >
                  {(
                    [
                      ["caseops_corpus", "CaseOps corpus"],
                      ["indian_kanoon", "Indian Kanoon"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                        setResearchSource(value);
                        setQueryValidationError(null);
                        setSearchCriteria(null);
                        setPage(0);
                      }}
                      data-testid={`research-source-${value.replace("_", "-")}`}
                      className={`min-w-0 px-2 py-1.5 text-xs font-medium ${
                        researchSource === value
                          ? "bg-[var(--color-ink)] text-white"
                          : "text-[var(--color-ink-2)]"
                      }`}
                      aria-pressed={researchSource === value}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {researchSource === "caseops_corpus" ? (
                <>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs text-[var(--color-mute-2)]">
                        Search type
                      </Label>
                      {modePinned ? (
                        <button
                          type="button"
                          onClick={() => {
                            setModePinned(false);
                            setSearchMode("keyword");
                            setQueryValidationError(null);
                          }}
                          data-testid="research-mode-auto"
                          className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                        >
                          Auto
                        </button>
                      ) : (
                        <span className="text-xs text-[var(--color-mute)]">
                          Auto
                        </span>
                      )}
                    </div>
                    <div
                      className="grid grid-cols-2 gap-1"
                      data-testid="research-mode-toggle"
                    >
                      {(
                        [
                          ["keyword", "Keyword"],
                          ["contextual", "Context"],
                          ["exact_citation", "Citation"],
                          ["party", "Party"],
                          ["court", "Court"],
                          ["judge", "Judge"],
                          ["act_section", "Act / section"],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => {
                            setSearchMode(value);
                            setModePinned(true);
                            setQueryValidationError(null);
                          }}
                          data-testid={`research-mode-${value.replace("_", "-")}`}
                          className={`min-w-0 rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                            effectiveSearchMode === value
                              ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-white"
                              : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                          }`}
                          aria-pressed={effectiveSearchMode === value}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label htmlFor="forum-filter" className="text-xs">
                      Forum
                    </Label>
                    <Select
                      value={forumLevel}
                      onValueChange={(value) =>
                        setForumLevel(value as ForumFilter)
                      }
                    >
                      <SelectTrigger
                        id="forum-filter"
                        data-testid="research-filter-forum"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any forum</SelectItem>
                        <SelectItem value="supreme_court">
                          Supreme Court
                        </SelectItem>
                        <SelectItem value="high_court">High Court</SelectItem>
                        <SelectItem value="tribunal">Tribunal</SelectItem>
                        <SelectItem value="lower_court">Lower court</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label htmlFor="court-filter" className="text-xs">
                      Court name contains
                    </Label>
                    <Input
                      id="court-filter"
                      form="research-search-form"
                      value={courtName}
                      onChange={(event) => {
                        setCourtName(event.target.value);
                        if (queryValidationError) setQueryValidationError(null);
                      }}
                      placeholder="Delhi, Bombay, Supreme…"
                      data-testid="research-filter-court"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label htmlFor="doctype-filter" className="text-xs">
                      Document type
                    </Label>
                    <Select
                      value={documentType}
                      onValueChange={(value) =>
                        setDocumentType(value as DocTypeFilter)
                      }
                    >
                      <SelectTrigger
                        id="doctype-filter"
                        data-testid="research-filter-doctype"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any type</SelectItem>
                        <SelectItem value="judgment">Judgment</SelectItem>
                        <SelectItem value="order">Order</SelectItem>
                        <SelectItem value="statute">Statute</SelectItem>
                        <SelectItem value="regulation">Regulation</SelectItem>
                        <SelectItem value="other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {effectiveSearchMode !== "act_section" ? (
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="act-section-filter" className="text-xs">
                        Act / section
                      </Label>
                      <Input
                        id="act-section-filter"
                        form="research-search-form"
                        value={actSection}
                        onChange={(event) => setActSection(event.target.value)}
                        placeholder="Optional, e.g. Section 138 NI Act"
                        data-testid="research-filter-act-section"
                      />
                    </div>
                  ) : null}

                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="year-from-filter" className="text-xs">
                        Decision year from
                      </Label>
                      <Input
                        id="year-from-filter"
                        form="research-search-form"
                        inputMode="numeric"
                        maxLength={4}
                        value={decisionYearFrom}
                        onChange={(event) => {
                          setDecisionYearFrom(event.target.value);
                          if (queryValidationError) setQueryValidationError(null);
                        }}
                        placeholder="2018"
                        data-testid="research-filter-year-from"
                        className="tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="year-to-filter" className="text-xs">
                        Decision year to
                      </Label>
                      <Input
                        id="year-to-filter"
                        form="research-search-form"
                        inputMode="numeric"
                        maxLength={4}
                        value={decisionYearTo}
                        onChange={(event) => {
                          setDecisionYearTo(event.target.value);
                          if (queryValidationError) setQueryValidationError(null);
                        }}
                        placeholder="2026"
                        data-testid="research-filter-year-to"
                        className="tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label htmlFor="party-role-filter" className="text-xs">
                      Party role
                    </Label>
                    <Select
                      value={partyRole}
                      onValueChange={(value) =>
                        setPartyRole(value as AuthoritySearchPartyRole)
                      }
                    >
                      <SelectTrigger
                        id="party-role-filter"
                        data-testid="research-filter-party-role"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any role</SelectItem>
                        <SelectItem value="petitioner">
                          Petitioner / Appellant
                        </SelectItem>
                        <SelectItem value="respondent">
                          Respondent / Defendant
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <Label htmlFor="outcome-filter" className="text-xs">
                      Outcome
                    </Label>
                    <Select
                      value={outcomeLabel || "any"}
                      onValueChange={(value) =>
                        setOutcomeLabel(value === "any" ? "" : value)
                      }
                    >
                      <SelectTrigger
                        id="outcome-filter"
                        data-testid="research-filter-outcome"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any outcome</SelectItem>
                        {OUTCOME_FILTER_OPTIONS.map((opt) => (
                          <SelectItem key={opt} value={opt}>
                            {opt}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* PG-110 + BUG-087: language dropdown supporting English, All
                      languages, and every individual Indian language in the corpus. */}
                  <div className="flex flex-col gap-1">
                    <Label
                      htmlFor="research-language-select"
                      className="text-xs text-[var(--color-mute-2)]"
                    >
                      Language
                    </Label>
                    <Select value={language} onValueChange={setLanguage}>
                      <SelectTrigger
                        id="research-language-select"
                        data-testid="research-language-select"
                        aria-label="Language"
                        className="h-9 w-full text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CORPUS_LANGUAGE_OPTIONS.map((opt) => (
                          <SelectItem
                            key={opt.code}
                            value={opt.code}
                            data-testid={`research-language-option-${opt.code}`}
                          >
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Owner decision D3 (8 Dec 2026): judgments and orders
                      under 3,000 characters are kept and are left out of a
                      search unless the lawyer asks. Staged like the other
                      filters: it applies on the next search. */}
                  <div className="flex flex-col gap-1.5">
                    <Label
                      id="research-short-label"
                      className="text-xs text-[var(--color-mute-2)]"
                    >
                      Judgments and orders under 3,000 characters
                    </Label>
                    <div
                      role="group"
                      aria-labelledby="research-short-label"
                      className="grid grid-cols-2 rounded-md border border-[var(--color-line)] bg-white"
                      data-testid="research-short-toggle"
                    >
                      <button
                        type="button"
                        onClick={() => setIncludeShort(false)}
                        data-testid="research-short-hidden"
                        className={`px-2.5 py-1.5 text-xs font-medium ${
                          !includeShort
                            ? "bg-[var(--color-ink)] text-white"
                            : "text-[var(--color-ink-2)]"
                        }`}
                        aria-pressed={!includeShort}
                      >
                        Left out
                      </button>
                      <button
                        type="button"
                        onClick={() => setIncludeShort(true)}
                        data-testid="research-short-shown"
                        className={`px-2.5 py-1.5 text-xs font-medium ${
                          includeShort
                            ? "bg-[var(--color-ink)] text-white"
                            : "text-[var(--color-ink-2)]"
                        }`}
                        aria-pressed={includeShort}
                      >
                        Included
                      </button>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    form="research-search-form"
                    variant="secondary"
                    size="sm"
                    disabled={!canSubmitSearch}
                    data-testid="research-apply-filters"
                    className="w-full"
                  >
                    Apply filters
                  </Button>

                  {hasSearched &&
                  visibleResults.length > 0 &&
                  hasAnyFacets &&
                  searchFacets &&
                  searchCriteria ? (
                    <ResearchFacetsRail
                      facets={searchFacets}
                      criteria={searchCriteria}
                      onApplyPatch={applyFacetPatch}
                    />
                  ) : null}
                </>
              ) : null}
            </aside>

            <section
              aria-label="Search results"
              className="order-1 flex min-w-0 flex-col gap-4 lg:order-2"
            >
              {researchSource === "caseops_corpus" && corpusCoverage ? (
                <div
                  className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-3 text-xs text-[var(--color-ink-2)]"
                  data-testid="research-corpus-coverage"
                >
                  <span className="font-semibold text-[var(--color-ink)]">
                    Corpus scope
                  </span>{" "}
                  {corpusCoverage.scope_summary}.{" "}
                  {corpusCoverage.document_count.toLocaleString()} documents; index{" "}
                  {enumLabel(corpusCoverage.index_state).toLowerCase()}.
                  {corpusCoverage.last_ingested_at
                    ? ` Latest ingest ${formatLegalDate(corpusCoverage.last_ingested_at)}.`
                    : " No completed ingest timestamp is available."}
                </div>
              ) : null}

              {!canSearch ? (
                <EmptyState
                  icon={LibraryBig}
                  title="You don't have access to authority search"
                  description="Ask a workspace admin for access to authority search."
                />
              ) : !hasSearched ? (
                <EmptyState
                  icon={Scale}
                  title="Search judgments, statutes, and citations"
                  description="Type a question, citation (AIR 1973 SC 1461), party name (Bachan Singh v. State of Punjab), or provision (Section 138 NI Act)."
                />
      ) : (
          researchSource === "caseops_corpus"
            ? searchQuery.isPending || searchQuery.isFetching
            : licensedSearchQuery.isFetching
        ) ? (
        <ResearchSearchProgress researchSource={researchSource} />
      ) : (
          researchSource === "indian_kanoon"
            ? licensedSearchQuery.isError
            : searchQuery.isError
        ) ? (
        <EmptyState
          icon={Scale}
          title={
            researchErrorCopy(
              researchSource === "indian_kanoon"
                ? licensedSearchQuery.error
                : searchQuery.error,
            ).title
          }
          description={
            researchErrorCopy(
              researchSource === "indian_kanoon"
                ? licensedSearchQuery.error
                : searchQuery.error,
            ).description
          }
          action={
            <Button
              size="sm"
              onClick={() =>
                researchSource === "indian_kanoon"
                  ? licensedSearchQuery.refetch()
                  : searchQuery.refetch()
              }
              data-testid="research-search-retry"
            >
              Retry search
            </Button>
          }
        />
      ) : researchSource === "indian_kanoon" ? (
        <IndianKanoonResults
          results={licensedSearchQuery.data?.results ?? []}
          call={licensedSearchQuery.data?.call ?? null}
          disclaimer={licensedSearchQuery.data?.disclaimer ?? null}
        />
      ) : visibleResults.length === 0 ? (
        <>
          <EmptyState
            icon={Scale}
            title={
              researchOutcomeCopy(searchOutcome, unreadableOnlyResults).title
            }
            description={
              unreadableOnlyResults
                ? researchOutcomeCopy(searchOutcome, true).description
                : (coverageNotice ??
                  researchOutcomeCopy(searchOutcome, false).description)
            }
          />
          {/* A search that found nothing says what it was told to leave
              out, so that the lawyer can bring it back. */}
          {searchOutcome === "no_matching_documents" && leftOutNote(searchCriteria) ? (
            <p
              className="text-center text-xs text-[var(--color-mute)]"
              data-testid="research-left-out-note"
            >
              {leftOutNote(searchCriteria)}
            </p>
          ) : null}
        </>
      ) : (
        <>
          {contextualPlan ? (
            <div
              className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-3 text-xs text-[var(--color-ink-2)]"
              data-testid="research-contextual-plan"
            >
              <span className="font-semibold text-[var(--color-ink)]">
                Context extracted
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  ...contextualPlan.statutes_or_sections,
                  ...contextualPlan.likely_issues,
                  ...contextualPlan.key_facts,
                  ...contextualPlan.timing_signals,
                ]
                  // Every extracted item is shown (list-cap audit, 2026-12-02).
                  .map((item) => (
                    <span
                      key={item}
                      className="rounded-full border border-[var(--color-line)] bg-white px-2 py-0.5"
                    >
                      {item}
                    </span>
                  ))}
              </div>
            </div>
          ) : null}
          {coverageNotice ? (
            <div
              className="rounded-lg border border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] px-4 py-3 text-xs text-[var(--color-warn-700)]"
              data-testid="research-coverage-notice"
            >
              {coverageNotice}
            </div>
          ) : null}
          <div className="flex w-full min-w-0 flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={reportMutation.isPending}
              onClick={() => reportMutation.mutate()}
              data-testid="research-save-report"
              className="w-full sm:w-auto"
            >
              {reportMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <FileCheck2 className="h-4 w-4" aria-hidden />
              )}
              Save report
            </Button>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <ul className="flex flex-col gap-3" data-testid="research-results">
              {visibleResults.map((result) => (
                <AuthorityCard
                  key={result.authority_document_id}
                  result={result}
                  fromHref={currentResearchHref}
                  saved={savedAuthorityIds.has(result.authority_document_id)}
                  canAnnotate={canAnnotate}
                  onSave={() => saveMutation.mutate(result)}
                  saving={
                    saveMutation.isPending &&
                    saveMutation.variables?.authority_document_id ===
                      result.authority_document_id
                  }
                />
              ))}
            </ul>
            {/* PG-110 (2026-05-01): paginate over the language-filtered
                result set. total_after_filter comes from the server. */}
            {totalAfterFilter > PAGE_SIZE ? (
              <div
                className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-3 text-sm"
                data-testid="research-pagination"
              >
                <span className="text-[var(--color-mute)]">
                  Showing {page * PAGE_SIZE + 1}–
                  {Math.min((page + 1) * PAGE_SIZE, totalAfterFilter)} of{" "}
                  {totalAfterFilter}
                  {searchCriteria?.language === "en"
                    ? " English-language matches"
                    : searchCriteria?.language === "any"
                      ? " matches across all languages"
                      : ` ${corpusLanguageLabel(searchCriteria?.language ?? "")} matches`}
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!hasPrevPage}
                    onClick={() => {
                      const nextPage = Math.max(0, page - 1);
                      setPage(nextPage);
                      if (researchSource === "caseops_corpus") {
                        syncCommittedCorpusUrl(searchCriteria, nextPage);
                      }
                    }}
                    data-testid="research-page-prev"
                  >
                    Prev
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!hasNextPage}
                    onClick={() => {
                      const nextPage = page + 1;
                      setPage(nextPage);
                      if (researchSource === "caseops_corpus") {
                        syncCommittedCorpusUrl(searchCriteria, nextPage);
                      }
                    }}
                    data-testid="research-page-next"
                  >
                    Next
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
            </section>
          </div>

          {canSearch && researchSource === "caseops_corpus" ? (
            <Card data-testid="research-official-crawlers-section">
              <CardHeader className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setCrawlersOpen((open) => !open)}
                    aria-expanded={crawlersOpen}
                    data-testid="research-official-crawlers-toggle"
                    className="flex items-center gap-2 text-left text-sm font-semibold text-[var(--color-ink)] hover:text-[var(--color-brand-700)]"
                  >
                    {crawlersOpen ? (
                      <ChevronDown className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                    )}
                    <Globe className="h-4 w-4 text-[var(--color-brand-700)]" aria-hidden />
                    Official tribunal &amp; court judgment portals
                  </button>
                  {canIngest ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={crawlerSyncMutation.isPending}
                      onClick={() => {
                        setCrawlersOpen(true);
                        crawlerSyncMutation.mutate(null);
                      }}
                      data-testid="research-crawler-sync-button"
                    >
                      {crawlerSyncMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                      )}
                      {crawlerSyncMutation.isPending
                        ? "Syncing portals…"
                        : "Sync official portals"}
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              {crawlersOpen ? (
                <CardContent className="flex flex-col gap-3 pt-0">
                  {crawlerSourcesQuery.isPending ? (
                    <p className="text-xs text-[var(--color-mute)]">
                      Loading official judgment crawler feeds…
                    </p>
                  ) : crawlerSourcesQuery.isError ? (
                    <p className="text-xs text-[var(--color-danger-600)]">
                      {apiErrorMessage(
                        crawlerSourcesQuery.error,
                        "Could not load official judgment crawler status.",
                      )}
                    </p>
                  ) : crawlerSourcesQuery.data ? (
                    <>
                      <div className="flex flex-col gap-1 text-xs text-[var(--color-ink-2)]">
                        <p>
                          {crawlerSourcesQuery.data.policy_note}{" "}
                          <span className="font-medium tabular-nums text-[var(--color-ink)]">
                            {crawlerSourcesQuery.data.total_crawler_documents.toLocaleString()}{" "}
                            crawled orders indexed across{" "}
                            {crawlerSourcesQuery.data.sources.length} official
                            portal(s).
                          </span>
                        </p>
                        <p
                          className="text-xs text-[var(--color-mute)]"
                          data-testid="research-crawler-schedule-note"
                        >
                          Automated nightly updates: official tribunal &amp;
                          regulator portals at 02:00 IST (with full OCR) · Supreme
                          Court &amp; 25 High Courts (AWS Open Data) at 03:30 IST.
                        </p>
                      </div>
                      {lastCrawlerSync ? (
                        <div
                          className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink-2)] tabular-nums"
                          data-testid="research-crawler-sync-summary"
                        >
                          Last sync checked {lastCrawlerSync.total_discovered} listing
                          item(s): {lastCrawlerSync.total_ingested} newly indexed,{" "}
                          {lastCrawlerSync.total_skipped_existing} already up to date,{" "}
                          {lastCrawlerSync.total_chunks_created} chunks embedded
                          {lastCrawlerSync.total_deferred_ocr > 0
                            ? `, ${lastCrawlerSync.total_deferred_ocr} scanned PDF(s) queued for nightly OCR`
                            : ""}
                          .
                        </div>
                      ) : null}
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {crawlerSourcesQuery.data.sources.map((src) => {
                          const syncingThisSource =
                            crawlerSyncMutation.isPending &&
                            Array.isArray(crawlerSyncMutation.variables) &&
                            crawlerSyncMutation.variables.length === 1 &&
                            crawlerSyncMutation.variables[0] === src.source_key;
                          return (
                            <div
                              key={src.source_key}
                              className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="font-semibold text-[var(--color-ink)]">
                                  {src.display_name}
                                </div>
                                {canIngest ? (
                                  <button
                                    type="button"
                                    disabled={crawlerSyncMutation.isPending}
                                    onClick={() =>
                                      crawlerSyncMutation.mutate([src.source_key])
                                    }
                                    data-testid={`research-crawler-sync-${src.source_key}`}
                                    className="shrink-0 rounded border border-[var(--color-line)] px-2 py-0.5 text-xs font-medium text-[var(--color-ink-2)] hover:border-[var(--color-brand-700)] hover:text-[var(--color-brand-700)] disabled:pointer-events-none disabled:border-transparent disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                                  >
                                    {syncingThisSource ? "Syncing…" : "Sync"}
                                  </button>
                                ) : null}
                              </div>
                              <div className="mt-0.5 text-[var(--color-mute)]">
                                {src.source_domain} ·{" "}
                                {codeLabel(src.forum_level, FORUM_LEVEL_LABELS)}
                              </div>
                              <div className="mt-1.5 flex items-center justify-between text-[var(--color-ink-2)] tabular-nums">
                                <span>
                                  {src.ingested_count.toLocaleString()} indexed
                                </span>
                                <span>
                                  {src.latest_decision_date
                                    ? `Latest ${formatLegalDate(src.latest_decision_date)}`
                                    : "Ready to sync"}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  ) : null}
                </CardContent>
              ) : null}
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

function ResearchSearchProgress({
  researchSource,
}: {
  researchSource: ResearchSource;
}) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1_000)));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const title =
    researchSource === "indian_kanoon"
      ? "Searching Indian Kanoon…"
      : "Searching source-backed legal authorities…";
  const stageMessage =
    researchSource === "indian_kanoon"
      ? "Querying the workspace-approved licensed provider and verifying source attribution…"
      : elapsedSeconds < 4
        ? "Matching query terms and filters across indexed judgments and statutes…"
        : elapsedSeconds < 10
          ? "Ranking candidate passages and checking citation treatment signals…"
          : "Finalizing ranked authorities and source links…";
  const elapsedLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(
    elapsedSeconds % 60,
  ).padStart(2, "0")}`;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="research-search-progress"
      className="flex flex-col items-center justify-center gap-2 rounded-xl border border-[var(--color-line)] bg-white px-6 py-10 text-center"
    >
      <Loader2
        className="h-6 w-6 animate-spin text-[var(--color-brand-700)]"
        aria-hidden
      />
      <div className="flex flex-wrap items-center justify-center gap-2">
        <p className="text-sm font-semibold text-[var(--color-ink)]">{title}</p>
        <span
          className="tabular-nums text-xs text-[var(--color-mute)]"
          data-testid="research-search-elapsed"
          aria-hidden="true"
        >
          {elapsedLabel}
        </span>
      </div>
      <p className="max-w-md text-xs text-[var(--color-mute)]">{stageMessage}</p>
    </div>
  );
}

function IndianKanoonResults({
  results,
  call,
  disclaimer,
}: {
  results: IndianKanoonSearchResult[];
  call: {
    cached: boolean;
    stale: boolean;
    freshness_warning: string | null;
    retrieved_at: string;
    estimated_cost_minor: number;
    currency: "INR";
    cost_basis: "verified_actual" | "fresh_cache" | "stale_cache";
  } | null;
  disclaimer: string | null;
}) {
  if (results.length === 0) {
    return (
      <EmptyState
        icon={Scale}
        title="No licensed-source matches"
        description="Indian Kanoon returned no documents for this exact query. Revise the terms or search the CaseOps corpus."
      />
    );
  }
  return (
    <div
      className="flex min-w-0 flex-col gap-3"
      data-testid="research-indian-kanoon-results"
    >
      <div
        className={`flex flex-col items-start gap-2 rounded-md border px-4 py-3 text-xs ${
          call?.stale
            ? "border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] text-[var(--color-warn-700)]"
            : "border-[var(--color-line)] bg-[var(--color-bg-2)] text-[var(--color-ink-2)]"
        }`}
        data-testid="research-indian-kanoon-attribution"
      >
        <picture data-testid="research-indian-kanoon-official-attribution">
          <source
            media="(max-width: 639px)"
            srcSet="https://api.indiankanoon.org/static/pics/ikanoon_mobile_powered_transparent.png"
          />
          {/* The provider's terms require this supplied logo to remain unaltered. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://api.indiankanoon.org/static/pics/ikanoon6_powered_transparent.png"
            alt="Powered by IKanoon"
            width={150}
            height={61}
            referrerPolicy="no-referrer"
          />
        </picture>
        {call ? (
          <span>
            {` · ${call.cached ? "Cached response" : "Licensed API response"}`}
            {call.estimated_cost_minor > 0
              ? ` · estimated provider cost ₹${(call.estimated_cost_minor / 100).toFixed(2)}`
              : " · no new provider charge"}
          </span>
        ) : null}
        {call?.freshness_warning ? (
          <p className="mt-1">{call.freshness_warning}</p>
        ) : null}
        {disclaimer ? <p className="mt-1">{disclaimer}</p> : null}
      </div>
      <ul className="flex flex-col gap-3">
        {results.map((result) => (
          <li
            key={result.document_id}
            className="rounded-lg border border-[var(--color-line)] bg-white p-4"
            data-testid={`research-indian-kanoon-result-${result.document_id}`}
          >
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                  <span className="font-medium text-[var(--color-ink-2)]">
                    {result.publisher}
                  </span>
                  <span>{enumLabel(result.document_type)}</span>
                  {result.decision_or_publication_date ? (
                    <span>
                      {formatLegalDate(result.decision_or_publication_date)}
                    </span>
                  ) : null}
                  {result.canonical_citation ? (
                    <span className="tabular-nums">
                      {result.canonical_citation}
                    </span>
                  ) : null}
                </div>
                <h3 className="mt-1 text-base font-semibold text-[var(--color-ink)]">
                  {result.title}
                </h3>
                {result.headline ? (
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--color-ink-2)]">
                    {result.headline}
                  </p>
                ) : null}
                <p className="mt-2 text-xs text-[var(--color-mute)]">
                  {enumLabel(result.authority_status)} ·{" "}
                  {enumLabel(result.binding_status)}
                </p>
              </div>
              <div className="shrink-0">
                <SourceAction
                  action={result.source_action}
                  compact
                  originSurface="research"
                />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function indianKanoonReadinessMessage(
  readiness: IndianKanoonReadiness | undefined,
): string {
  if (!readiness) {
    return "Licensed-source readiness could not be determined.";
  }
  if (readiness.state === "blocked_disabled") {
    const missing = indianKanoonMissingSetup(readiness);
    return missing.length
      ? `Indian Kanoon search is disabled because setup is incomplete: ${missing.join(", ")}. No provider call will be made.`
      : "Indian Kanoon search is disabled by the runtime switch. No provider call will be made.";
  }
  if (readiness.state === "blocked_missing_config") {
    const missing = indianKanoonMissingSetup(readiness);
    return `Indian Kanoon search setup is incomplete: ${missing.join(", ") || "provider settings"}. No provider call will be made.`;
  }
  if (readiness.state === "blocked_terms") {
    return `Licensed access has invalid or expired terms metadata: ${readiness.invalid_terms_config.join(", ") || "terms dates"}.`;
  }
  if (readiness.state === "blocked_costs") {
    return `Licensed access is missing verified cost profiles: ${readiness.missing_cost_categories.join(", ")}.`;
  }
  if (readiness.state === "blocked_budget") {
    return "Licensed access has exhausted its configured machine budget.";
  }
  return "Licensed-source readiness could not be determined.";
}

function indianKanoonMissingSetup(readiness: IndianKanoonReadiness): string[] {
  const names = readiness.missing_config_names;
  const categories: string[] = [];
  if (names.some((name) => name.includes("TOKEN"))) {
    categories.push("provider credentials");
  }
  if (names.some((name) => name.includes("TERMS_"))) {
    categories.push("contractual terms");
  }
  if (names.some((name) => name.includes("PERMITTED_USES"))) {
    categories.push("permitted uses");
  }
  if (names.some((name) => name.includes("RETENTION"))) {
    categories.push("retention policy");
  }
  if (names.some((name) => name.includes("BUDGET"))) {
    categories.push("machine budgets");
  }
  if (readiness.missing_cost_categories.length > 0) {
    categories.push("verified cost profiles");
  }
  return categories;
}

function researchErrorCopy(error: unknown): {
  title: string;
  description: string;
} {
  if (error instanceof DOMException && error.name === "AbortError") {
    return {
      title: "Request timed out",
      description:
        "The committed query and filters are still here. Retry the same search or narrow its scope.",
    };
  }
  if (error instanceof ApiError && error.status === 403) {
    return {
      title: "Permission denied",
      description:
        "Your account cannot search this source scope. Ask a workspace admin to review authorities:search access.",
    };
  }
  if (error instanceof ApiError && error.status === 422) {
    return {
      title: "Query invalid",
      description:
        "Review the query and filters, then submit again. Your last committed search has not been replaced.",
    };
  }
  if (error instanceof ApiError && error.status === 503) {
    return {
      title: "Provider unavailable",
      description:
        "The research provider is temporarily unavailable. Your committed query was preserved; retry later.",
    };
  }
  return {
    title: "Search failed",
    description:
      error instanceof ApiError
        ? error.detail
        : "The workspace API could not complete the search. Your committed query was preserved; retry when connectivity is restored.",
  };
}

const AUTHORITY_SEARCH_MODES: AuthoritySearchMode[] = [
  "keyword",
  "contextual",
  "exact_citation",
  "party",
  "court",
  "judge",
  "act_section",
];

function isValidAuthoritySearchMode(
  value: string | null | undefined,
): value is AuthoritySearchMode {
  return AUTHORITY_SEARCH_MODES.includes(value as AuthoritySearchMode);
}

function parseAuthoritySearchMode(
  value: string | null | undefined,
): AuthoritySearchMode {
  return isValidAuthoritySearchMode(value) ? value : "keyword";
}

function parseForumFilter(value: string | null | undefined): ForumFilter {
  const allowed: ForumFilter[] = [
    "any",
    "supreme_court",
    "high_court",
    "tribunal",
    "lower_court",
  ];
  return allowed.includes(value as ForumFilter)
    ? (value as ForumFilter)
    : "any";
}

function parseDocTypeFilter(value: string | null | undefined): DocTypeFilter {
  const allowed: DocTypeFilter[] = [
    "any",
    "judgment",
    "order",
    "statute",
    "regulation",
    "other",
  ];
  return allowed.includes(value as DocTypeFilter)
    ? (value as DocTypeFilter)
    : "any";
}

const VALID_CORPUS_LANGUAGES = new Set(
  CORPUS_LANGUAGE_OPTIONS.map((opt) => opt.code),
);

function parseLanguageFilter(value: string | null | undefined): string {
  const normalized = (value ?? "").trim().toLowerCase();
  return VALID_CORPUS_LANGUAGES.has(normalized) ? normalized : "en";
}

function parseYearString(value: string | null | undefined): number | null {
  const trimmed = (value ?? "").trim();
  if (!/^\d{4}$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return parsed >= 1947 && parsed <= 2100 ? parsed : null;
}

function parsePartyRoleFilter(
  value: string | null | undefined,
): AuthoritySearchPartyRole {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "petitioner" || normalized === "respondent") {
    return normalized;
  }
  return "any";
}

function parsePageParam(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 1000 ? parsed : 0;
}

type ParsedResearchUrlState = {
  query: string;
  mode: AuthoritySearchMode;
  forumLevel: ForumFilter;
  courtName: string;
  documentType: DocTypeFilter;
  actSection: string;
  decisionYearFrom: string;
  decisionYearTo: string;
  partyRole: AuthoritySearchPartyRole;
  outcomeLabel: string;
  language: string;
  includeShort: boolean;
  page: number;
  answerId: string | null;
  isAnswerUrl: boolean;
  hasExplicitSearchMode: boolean;
  criteria: SearchCriteria | null;
  signature: string;
};

function parseResearchUrlState(
  params: Pick<URLSearchParams, "get"> | null | undefined,
): ParsedResearchUrlState {
  const query = (params?.get("q") ?? params?.get("query") ?? "").trim();
  const rawMode = (params?.get("mode") ?? "").trim();
  const rawTab = (params?.get("tab") ?? "").trim();
  const answerId = (params?.get("answer") ?? "").trim() || null;
  const isAnswerUrl =
    rawTab === "answer" || rawMode === "answer" || Boolean(answerId);
  const hasExplicitSearchMode = isValidAuthoritySearchMode(rawMode);
  const mode = parseAuthoritySearchMode(rawMode);
  const forumLevel = parseForumFilter(params?.get("forum"));
  const courtName = (params?.get("court") ?? "").trim();
  const documentType = parseDocTypeFilter(params?.get("type"));
  const actSection = (params?.get("act") ?? "").trim();
  const parsedYearFrom = parseYearString(params?.get("year_from"));
  const parsedYearTo = parseYearString(params?.get("year_to"));
  const decisionYearFrom = parsedYearFrom !== null ? String(parsedYearFrom) : "";
  const decisionYearTo = parsedYearTo !== null ? String(parsedYearTo) : "";
  const partyRole = parsePartyRoleFilter(params?.get("party_role"));
  const outcomeLabel = (params?.get("outcome") ?? "").trim();
  const language = parseLanguageFilter(params?.get("lang"));
  const rawShort = (params?.get("short") ?? "").trim().toLowerCase();
  const includeShort = rawShort === "1" || rawShort === "true";
  const page = parsePageParam(params?.get("page"));
  const hasCommitted =
    !isAnswerUrl &&
    (query.length >= 2 || (mode === "court" && courtName.length >= 2));
  const criteria: SearchCriteria | null = hasCommitted
    ? {
        query,
        forumLevel,
        courtName,
        documentType,
        actSection,
        decisionYearFrom,
        decisionYearTo,
        partyRole,
        outcomeLabel,
        language,
        includeShort,
        searchMode: mode,
      }
    : null;
  const signature = JSON.stringify({
    query,
    mode,
    forumLevel,
    courtName,
    documentType,
    actSection,
    decisionYearFrom,
    decisionYearTo,
    partyRole,
    outcomeLabel,
    language,
    includeShort,
    page,
    isAnswerUrl,
    answerId,
  });
  return {
    query,
    mode,
    forumLevel,
    courtName,
    documentType,
    actSection,
    decisionYearFrom,
    decisionYearTo,
    partyRole,
    outcomeLabel,
    language,
    includeShort,
    page,
    answerId,
    isAnswerUrl,
    hasExplicitSearchMode,
    criteria,
    signature,
  };
}

function buildResearchSearchHref(
  criteria: SearchCriteria | null,
  pageIndex: number,
  extra?: { matter?: string | null; from?: string | null },
): string {
  const params = new URLSearchParams();
  if (criteria) {
    const trimmedQ = criteria.query.trim();
    const trimmedCourt = criteria.courtName.trim();
    const trimmedAct = criteria.actSection.trim();
    const trimmedOutcome = criteria.outcomeLabel.trim();
    if (trimmedQ) params.set("q", trimmedQ);
    params.set("mode", criteria.searchMode);
    if (criteria.forumLevel !== "any") params.set("forum", criteria.forumLevel);
    if (trimmedCourt) params.set("court", trimmedCourt);
    if (criteria.documentType !== "any") params.set("type", criteria.documentType);
    if (trimmedAct && criteria.searchMode !== "act_section") {
      params.set("act", trimmedAct);
    }
    if (criteria.decisionYearFrom) params.set("year_from", criteria.decisionYearFrom);
    if (criteria.decisionYearTo) params.set("year_to", criteria.decisionYearTo);
    if (criteria.partyRole !== "any") params.set("party_role", criteria.partyRole);
    if (trimmedOutcome) params.set("outcome", trimmedOutcome);
    if (criteria.language !== "en") params.set("lang", criteria.language);
    if (criteria.includeShort) params.set("short", "1");
    if (pageIndex > 0) params.set("page", String(pageIndex));
  }
  if (extra?.matter) params.set("matter", extra.matter);
  if (extra?.from) params.set("from", extra.from);
  const qs = params.toString();
  return qs ? `/app/research?${qs}` : "/app/research";
}

function leftOutNote(criteria: SearchCriteria | null): string | null {
  if (!criteria) return null;
  const short = !criteria.includeShort;
  const otherLanguages = criteria.language === "en";
  const specificLanguage = criteria.language !== "en" && criteria.language !== "any";
  if (specificLanguage) {
    const langLabel = corpusLanguageLabel(criteria.language);
    return short
      ? `Results were filtered to ${langLabel} and left out judgments under 3,000 characters. Choose All languages or include short judgments above and search again.`
      : `Results were filtered to ${langLabel}. Choose All languages above and search again to search across every supported language.`;
  }
  if (short && otherLanguages) {
    return "Judgments and orders under 3,000 characters, and copies in other languages, were left out of this search. Include them above and search again.";
  }
  if (short) {
    return "Judgments and orders under 3,000 characters were left out of this search. Include them above and search again.";
  }
  if (otherLanguages) {
    return "Copies in other languages were left out of this search. Choose All languages above and search again.";
  }
  return null;
}

function researchOutcomeCopy(
  outcome: AuthoritySearchOutcome | null,
  unreadableOnlyResults: boolean,
): { title: string; description: string } {
  if (unreadableOnlyResults || outcome === "unreadable_filtered") {
    return {
      title: "Matching documents are unreadable",
      description:
        "Matching records were omitted because their extracted title or text is not readable enough to preview. Review official source records before relying on them.",
    };
  }
  if (outcome === "corpus_unavailable") {
    return {
      title: "Corpus unavailable",
      description:
        "No searchable authority corpus is available. Retry after corpus health is restored.",
    };
  }
  if (outcome === "index_stale") {
    return {
      title: "Index stale",
      description:
        "The index is behind corpus evidence, so zero matches is not conclusive. Retry after indexing is reconciled.",
    };
  }
  if (outcome === "provider_unavailable") {
    return {
      title: "Provider unavailable",
      description:
        "The configured provider is unavailable. Retry the preserved query later.",
    };
  }
  if (outcome === "query_invalid") {
    return {
      title: "Refine your search input",
      description:
        "Please enter sufficient factual or legal details for this search mode.",
    };
  }
  if (outcome === "offset_out_of_range") {
    return {
      title: "Page no longer available",
      description:
        "The result set changed. Return to the previous page or rerun the search.",
    };
  }
  return {
    title: "No matching documents",
    description:
      "No indexed document matched this committed query and scope. Broaden filters or refine the query.",
  };
}

// BUG-01 (2026-12-16 / 2026-12-17): Indic/Devanagari structural OCR corruption,
// Vedic tone noise, SUVAS Tesseract English-bleed, and legacy PDF ToUnicode
// font-swap signatures (mirrors backend retrieval.py).
const INDIC_EMBEDDED_ASCII_ARTIFACT_RE =
  /(?:[\u0900-\u097F\u0A80-\u0AFF][A-Za-z0-9&~^@#$%*=<>|\\][\u0900-\u097F\u0A80-\u0AFF])|(?:[\u0900-\u097F\u0A80-\u0AFF]{2,}[&~^@#$%*=<>|\\])/;
const INDIC_LEADING_MATRA_RE =
  /(?:^|[\s(\[{"'—–-])[\u093E-\u094C\u094E\u094F\u0ABE-\u0ACC]/;
const DEVANAGARI_HALANT_MATRA_RE = /\u094D[\u093E-\u094C\u094E\u094F]/;
const DEVANAGARI_DOUBLE_MATRA_RE =
  /(?:[\u093F-\u094C][\u093E-\u094C])|(?:\u093E[\u093E-\u0944\u0946\u0949-\u094C])/;
const DEVANAGARI_VEDIC_TONE_RE = /[\u0951\u0952]/;
const DEVANAGARI_LEGACY_FONT_CORRUPTION_RE =
  /(?:लदवाणी|न्यायलनणणय|लनणणय|अधिधनयम|धलिखलिखित|परकामय|अपीिकताण|लवकासक|लनमाणण|प्रलतवादी|प्रलहृया|लवरुद्ध|के\s+िे[िल]|ठरिवात|नयायालय|आलण|अपीि|न्यायािय|लियाणदी|संदभाणत|कायणपद्धती|लवलशष्ट|लविंबाने|लवभागीय|बाजूिा|मािकाने|शाक\s+बाचाबाची|बनमाम|हररयमाणमा|रमाज्य|आपरमाधधिक|इंजीमे|ायिनणय|जस्पी5|स्थानि[5&]|जाषामभा|जनुवाध्ति|थाषा|अचुवादित|निर्बिधत|उद्मूत|अधिकाय्य|आढकले|आढबलले|फेटाछ|नन्\u200d्यायाधीश|न्\u200dन्यायाल|आशक्षेप|कायश्यांतर्गत|अपीलकल्य|बेकादेशीर|नह्हते|प्रयत्र|स्वातंत्रयासह|विचाराह\s+बाब|न्यायाल्याने|यूल\s+संस्करण)/;
const DEVANAGARI_ASCII_ALLOWLIST = new Set([
  "act", "adv", "air", "am", "anr", "app", "apr", "arb", "art", "arts", "atm",
  "auda", "aug", "bhel", "bns", "bnss", "bsa", "ca", "cat", "cbi", "cctv",
  "cestat", "cgst", "cid", "cit", "civ", "cj", "cji", "cma", "cmp", "cnr",
  "co", "code", "corp", "cpc", "cr", "cra", "crl", "crpc", "cs", "cw",
  "dda", "dec", "dna", "dr", "drat", "drt", "dt", "dw", "ed", "eg", "emi",
  "etc", "eu", "ex", "feb", "fir", "fri", "gd", "govt", "gpa", "gps", "gst",
  "hc", "hdfc", "http", "https", "huda", "ia", "ibc", "ibid", "icici", "id",
  "ie", "iea", "igst", "ii", "iii", "inc", "infra", "insc", "ipc", "it",
  "itat", "iv", "ix", "jan", "jj", "jr", "jul", "jun", "lic", "llp", "lpa",
  "ltd", "ma", "manu", "mar", "may", "mcd", "mcoca", "misc", "mlc", "mon",
  "mou", "mr", "mrs", "ms", "ncb", "nclat", "nclt", "nct", "ndps", "ngt",
  "nhrc", "ni", "nia", "no", "noc", "noida", "nos", "nov", "oct", "order",
  "ors", "os", "osa", "otp", "page", "pan", "para", "paras", "part", "pdf",
  "per", "pin", "pm", "pmla", "poa", "pocso", "psu", "pvt", "pw", "pwd",
  "rbi", "rd", "rfa", "rs", "rsa", "rule", "sat", "sbi", "sc", "scc", "scr",
  "sebi", "sec", "secs", "section", "sep", "sept", "sgst", "sh", "slp", "sms",
  "smt", "spa", "spl", "sr", "st", "sun", "supp", "supra", "tada", "tan",
  "tds", "thu", "tue", "uapa", "uk", "un", "uoi", "url", "us", "vs", "vi",
  "vii", "viii", "viz", "vol", "wed", "wp", "wpc", "xi", "xii", "xiii", "xiv",
  "xv", "xx", "and", "for", "in", "of", "on", "or", "the", "to", "by", "at",
  "from", "with",
]);

function hasDevanagariEnglishOcrBleed(text: string): boolean {
  const devCount = (text.match(/[\u0900-\u097F]/g) ?? []).length;
  if (devCount < 20) return false;
  const totalLetters = (text.match(/[\p{L}\p{M}]/gu) ?? []).length;
  if (totalLetters === 0 || devCount / totalLetters < 0.55) return false;

  const rawTokens = text.split(/\s+/).filter(Boolean);
  const stripEdge = (tok: string) =>
    tok.replace(/^[.,;:()[\]{}"'`“”‘’—–\-|।॥]+|[.,;:()[\]{}"'`“”‘’—–\-|।॥]+$/g, "");
  const isPureAsciiAlpha = (tok: string) => /^[A-Za-z]+$/.test(tok);
  const isDev = (tok: string) => /[\u0900-\u097F]/.test(tok);

  let idx = 0;
  while (idx < rawTokens.length) {
    const raw = rawTokens[idx];
    if (raw.startsWith("(") && raw.endsWith(")")) {
      idx += 1;
      continue;
    }
    const stripped = stripEdge(raw);
    if (!isPureAsciiAlpha(stripped)) {
      idx += 1;
      continue;
    }
    let runEnd = idx;
    const runTokens: string[] = [];
    const runRaws: string[] = [];
    while (runEnd < rawTokens.length) {
      const candRaw = rawTokens[runEnd];
      const cand = stripEdge(candRaw);
      if (isPureAsciiAlpha(cand)) {
        runTokens.push(cand);
        runRaws.push(candRaw);
        runEnd += 1;
      } else {
        break;
      }
    }
    const prevTok = idx > 0 ? rawTokens[idx - 1] : "";
    const nextTok = runEnd < rawTokens.length ? rawTokens[runEnd] : "";
    const lastRaw = runRaws[runRaws.length - 1] ?? "";
    const nextIsDevOrEnd =
      isDev(nextTok) ||
      /^[०-९\d]/.test(nextTok) ||
      nextTok === "|" ||
      nextTok === "।" ||
      nextTok === "॥" ||
      /[\]|।॥’']$/.test(lastRaw);

    if (isDev(prevTok) && nextIsDevOrEnd && runTokens.length >= 1 && runTokens.length <= 3) {
      const lowerSet = new Set(runTokens.map((t) => t.toLowerCase()));
      const isParenPhrase =
        (runRaws[0] ?? "").startsWith("(") && lastRaw.endsWith(")");
      const hasLegalRunWord = [
        "v", "vs", "versus", "act", "ltd", "pvt", "court", "state", "india",
      ].some((w) => lowerSet.has(w));
      if (!isParenPhrase && !hasLegalRunWord) {
        const suspicious = runTokens.some((tok) => {
          const lower = tok.toLowerCase();
          if (DEVANAGARI_ASCII_ALLOWLIST.has(lower) || tok.length === 1) {
            return false;
          }
          if (/^[a-z]{2,8}$/.test(tok)) return true;
          if (/^[A-Z][a-z]{1,2}$/.test(tok)) return true;
          if (runTokens.length <= 3 && tok.length <= 4 && /^[A-Z]+$/.test(tok)) {
            return true;
          }
          return /[a-z][A-Z]|[A-Z][a-z][A-Z]/.test(tok);
        });
        if (suspicious) return true;
      }
    }
    idx = runEnd;
  }
  return false;
}

/**
 * BUG-021 (Ram 2026-04-26) + BUG-026 (Ram 2026-04-27 reopen): detect
 * snippets where OCR has degraded to mojibake.
 *
 * Real prod failure samples (added 2026-04-27 after BUG-026 reopen):
 *   "120-?J, '>2> 420, 427, 488 $O 477 .*J.:J."  ← ASCII mojibake
 *   "( $ &  Y P 9>'>(   "                          ← ASCII mojibake
 *
 * Original v1 detector (\uFFFD + control chars + single-letter density)
 * missed all of these because they use plain ASCII in nonsense
 * patterns. v2 adds:
 *  - High punctuation-to-letter ratio
 *  - High percentage of tokens with non-alphanumeric characters
 *  - Density of mid-token punctuation (`?J`, `$O`, `:J`, `>2>`)
 *
 * Tuned conservatively but ALL three v2 heuristics fire on the prod
 * failure samples above. Verified by tests/e2e/ram-batch-2026-04-26-prod.spec.ts.
 */
export function isGarbledSnippet(text: string | null | undefined): boolean {
  if (!text) return false;
  // BUG-03 (2026-12-15) + BUG-01 (2026-12-16 / 2026-12-17): PDF glyph-encoding
  // `(cid:N)` tokens, stray ASCII/digits/symbols inside Indic words, impossible
  // matra/halant sequences, Vedic accent OCR noise, SUVAS English-in-Devanagari
  // bleed, and legacy Devanagari ToUnicode font-swap glyphs are unambiguous
  // encoding corruption even in short titles or snippets.
  if (/\(cid:\s*\d+\)/i.test(text)) return true;
  if (INDIC_EMBEDDED_ASCII_ARTIFACT_RE.test(text)) return true;
  const normalized = text.normalize("NFC");
  if (
    INDIC_LEADING_MATRA_RE.test(normalized) ||
    DEVANAGARI_HALANT_MATRA_RE.test(normalized) ||
    DEVANAGARI_DOUBLE_MATRA_RE.test(normalized) ||
    DEVANAGARI_VEDIC_TONE_RE.test(normalized) ||
    DEVANAGARI_LEGACY_FONT_CORRUPTION_RE.test(normalized) ||
    hasDevanagariEnglishOcrBleed(normalized)
  ) {
    return true;
  }
  if (text.length < 40) return false;
  // v1: Replacement char (U+FFFD) is an unambiguous decoding failure.
  const replacementChars = (text.match(/\uFFFD/g) ?? []).length;
  if (replacementChars / text.length > 0.02) return true;
  // v1: Box-drawing / private-use / weird-symbol density.
  const oddChars = (
    text.match(/[\u2500-\u259F\uE000-\uF8FF\u2630-\u2BFF]/g) ?? []
  ).length;
  if (oddChars / text.length > 0.05) return true;
  // v1: Single-letter density (broken-ligature OCR fragments).
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length >= 20) {
    const singletons = tokens.filter((t) => t.length === 1).length;
    if (singletons / tokens.length > 0.4) return true;
  }
  // v2 (BUG-026 reopen + BUG-087/AISH-09 Unicode-safe): count all Unicode
  // letters and Indic combining marks (excluding ZWJ/ZWNJ format characters
  // from the denominator) so clean Hindi, Tamil, Marathi, Bengali, Gujarati,
  // Kannada, Telugu, Malayalam, Punjabi, and Urdu judgments are never dropped.
  const letters = (text.match(/[\p{L}\p{M}]/gu) ?? []).length;
  const effectiveLength = text.replace(/[\u200c\u200d]/g, "").length || text.length;
  const letterRatio = letters / effectiveLength;
  if (letterRatio < 0.45 && text.length >= 60) return true;
  // Tokens containing non-alphanumeric mid-token chars (e.g. `?J`,
  // `$O`, `:J`, `>2>`, `120-?J`). Real legal text has clean tokens.
  // Admits Indic ZWJ/ZWNJ (\u200c, \u200d), Devanagari abbreviation sign ॰ (\u0970),
  // brackets [, ], and double quotes ".
  if (tokens.length >= 8) {
    const dirtyTokens = tokens.filter(
      (t) =>
        /[^\p{L}\p{M}\p{N}\u200c\u200d\u0970.,;:()\-'/&[\]"%—–₹।॥،؛؟’‘“”]/u.test(t) ||
        // Mid-token punctuation that isn't a comma/period at the end.
        /[A-Za-z]\?[A-Za-z]/.test(t) ||
        /[A-Za-z]\$[A-Za-z]/.test(t) ||
        /[A-Za-z]>[A-Za-z]/.test(t),
    ).length;
    if (dirtyTokens / tokens.length > 0.3) return true;
  }
  // ASCII-Latin OCR fragment check applies strictly to ASCII tokens.
  const asciiAlphaTokens = tokens.filter(
    (t) => /[A-Za-z]/.test(t) && /^[\x20-\x7E]+$/.test(t),
  );
  if (asciiAlphaTokens.length >= 12) {
    const suspiciousTokens = asciiAlphaTokens.filter(looksLikeOcrFragment).length;
    if (suspiciousTokens / asciiAlphaTokens.length > 0.35) return true;
  }
  return false;
}

const COMMON_LEGAL_ACRONYMS = new Set([
  "ai",
  "arb",
  "bns",
  "bnss",
  "bsa",
  "cbi",
  "cpc",
  "crl",
  "crpc",
  "drat",
  "drt",
  "fir",
  "hc",
  "ipc",
  "llp",
  "ltd",
  "nclat",
  "nclt",
  "ni",
  "pdf",
  "sc",
  "slp",
  "wpc",
]);

function looksLikeOcrFragment(token: string): boolean {
  const stripped = token.replace(/^[.,;:()[\]{}"'`]+|[.,;:()[\]{}"'`]+$/g, "");
  if (stripped.length < 3 || !/[A-Za-z]/.test(stripped)) return false;
  if (/[A-Za-z]\d|\d[A-Za-z]/.test(stripped)) return true;

  const letters = stripped.replace(/[^A-Za-z]/g, "");
  if (letters.length < 3) return false;
  const lowered = letters.toLowerCase();
  if (COMMON_LEGAL_ACRONYMS.has(lowered)) return false;
  if (letters.length >= 4 && /([A-Za-z])\1{3,}/.test(letters)) return true;
  if (letters.length >= 4 && !/[aeiouAEIOU]/.test(letters)) return true;
  if (/[a-z][A-Z]{2,}|[A-Z][a-z][A-Z]/.test(stripped)) return true;
  if (letters.length <= 5 && /[A-Za-z].*[.:~].*[A-Za-z]/.test(stripped)) {
    return true;
  }
  return false;
}

function isUnreadableAuthorityResult(result: AuthoritySearchResult): boolean {
  const previewParts = [result.title, result.summary, result.snippet];
  return (
    previewParts.some((part) => isGarbledSnippet(part)) ||
    isGarbledSnippet(previewParts.join("\n"))
  );
}

function ResearchFacetsRail({
  facets,
  criteria,
  onApplyPatch,
}: {
  facets: AuthoritySearchFacets;
  criteria: SearchCriteria;
  onApplyPatch: (patch: Partial<SearchCriteria>) => void;
}) {
  const hasActiveFacet =
    criteria.forumLevel !== "any" ||
    Boolean(criteria.courtName.trim()) ||
    criteria.documentType !== "any" ||
    Boolean(criteria.decisionYearFrom) ||
    Boolean(criteria.decisionYearTo) ||
    criteria.partyRole !== "any" ||
    Boolean(criteria.outcomeLabel.trim());

  return (
    <aside
      aria-label="Refine search facets"
      data-testid="research-facets-rail"
      className="flex flex-col gap-4 rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--color-ink)]">
          Refine results
        </span>
        {hasActiveFacet ? (
          <button
            type="button"
            onClick={() =>
              onApplyPatch({
                forumLevel: "any",
                courtName: "",
                documentType: "any",
                decisionYearFrom: "",
                decisionYearTo: "",
                partyRole: "any",
                outcomeLabel: "",
              })
            }
            data-testid="research-facets-clear"
            className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
          >
            Clear
          </button>
        ) : null}
      </div>

      {facets.by_forum.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--color-mute)]">
            Forum
          </span>
          <div className="flex flex-col gap-1">
            {facets.by_forum.map((bucket) => {
              const active = criteria.forumLevel === bucket.value;
              return (
                <button
                  key={bucket.value}
                  type="button"
                  aria-pressed={active}
                  data-testid={`research-facet-forum-${bucket.value}`}
                  onClick={() =>
                    onApplyPatch({
                      forumLevel: active
                        ? "any"
                        : (bucket.value as ForumFilter),
                    })
                  }
                  className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                      : "text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                  }`}
                >
                  <span className="truncate">{bucket.label}</span>
                  <span className="shrink-0 tabular-nums text-[var(--color-mute)]">
                    {bucket.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {facets.by_year.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--color-mute)]">
            Decision year
          </span>
          <div className="flex flex-wrap gap-1.5">
            {facets.by_year.map((bucket) => {
              const active =
                criteria.decisionYearFrom === bucket.value &&
                criteria.decisionYearTo === bucket.value;
              return (
                <button
                  key={bucket.value}
                  type="button"
                  aria-pressed={active}
                  data-testid={`research-facet-year-${bucket.value}`}
                  onClick={() =>
                    onApplyPatch(
                      active
                        ? { decisionYearFrom: "", decisionYearTo: "" }
                        : {
                            decisionYearFrom: bucket.value,
                            decisionYearTo: bucket.value,
                          },
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs tabular-nums ${
                    active
                      ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                      : "border-[var(--color-line)] bg-[var(--color-bg-2)] text-[var(--color-ink-2)] hover:bg-white"
                  }`}
                >
                  <span>{bucket.label}</span>
                  <span className="text-[var(--color-mute)]">
                    ({bucket.count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {facets.by_court.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--color-mute)]">
            Court / Tribunal
          </span>
          <div className="flex flex-col gap-1">
            {facets.by_court.map((bucket) => {
              const active =
                criteria.courtName.trim().toLowerCase() ===
                bucket.value.trim().toLowerCase();
              return (
                <button
                  key={bucket.value}
                  type="button"
                  aria-pressed={active}
                  data-testid={`research-facet-court-${bucket.value}`}
                  onClick={() =>
                    onApplyPatch({ courtName: active ? "" : bucket.value })
                  }
                  className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                      : "text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                  }`}
                >
                  <span className="truncate">{bucket.label}</span>
                  <span className="shrink-0 tabular-nums text-[var(--color-mute)]">
                    {bucket.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {facets.by_document_type.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--color-mute)]">
            Document type
          </span>
          <div className="flex flex-col gap-1">
            {facets.by_document_type.map((bucket) => {
              const active = criteria.documentType === bucket.value;
              return (
                <button
                  key={bucket.value}
                  type="button"
                  aria-pressed={active}
                  data-testid={`research-facet-type-${bucket.value}`}
                  onClick={() =>
                    onApplyPatch({
                      documentType: active
                        ? "any"
                        : (bucket.value as DocTypeFilter),
                    })
                  }
                  className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                      : "text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                  }`}
                >
                  <span className="truncate">{bucket.label}</span>
                  <span className="shrink-0 tabular-nums text-[var(--color-mute)]">
                    {bucket.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {facets.by_outcome.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--color-mute)]">
            Outcome
          </span>
          <div className="flex flex-col gap-1">
            {facets.by_outcome.map((bucket) => {
              const active =
                criteria.outcomeLabel.trim().toLowerCase() ===
                bucket.value.trim().toLowerCase();
              return (
                <button
                  key={bucket.value}
                  type="button"
                  aria-pressed={active}
                  data-testid={`research-facet-outcome-${bucket.value}`}
                  onClick={() =>
                    onApplyPatch({ outcomeLabel: active ? "" : bucket.value })
                  }
                  className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--color-brand-50)] font-semibold text-[var(--color-brand-700)]"
                      : "text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                  }`}
                >
                  <span className="truncate">{bucket.label}</span>
                  <span className="shrink-0 tabular-nums text-[var(--color-mute)]">
                    {bucket.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </aside>
  );
}

function AuthorityCard({
  result,
  fromHref,
  saved,
  canAnnotate,
  onSave,
  saving,
}: {
  result: AuthoritySearchResultWithSignal;
  fromHref: string;
  saved: boolean;
  canAnnotate: boolean;
  onSave: () => void;
  saving: boolean;
}) {
  const viewerHref = authorityViewerHref(result.authority_document_id, fromHref);
  const treatmentHref = `${viewerHref}#citation-treatment`;
  const hasExternalSource = result.source_action?.state === "available";
  return (
    <li className="rounded-xl border border-[var(--color-line)] bg-white p-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          {/* BUG-083: show clean legal metadata only — omit raw Publisher,
              internal score, and noisy header date clutter. */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
            <span className="inline-flex items-center rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2 py-0.5 font-medium text-[var(--color-ink-2)]">
              {codeLabel(result.forum_level, FORUM_LEVEL_LABELS)}
            </span>
            <span className="font-medium text-[var(--color-ink-2)]">{result.court_name}</span>
            {result.bench_name ? <span>· {result.bench_name}</span> : null}
            {result.case_reference ? (
              <span className="tabular-nums">· {result.case_reference}</span>
            ) : null}
            {result.neutral_citation ? (
              <span className="tabular-nums">· {result.neutral_citation}</span>
            ) : null}
            {result.outcome_label ? (
              <span
                className="inline-flex items-center rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2 py-0.5 font-medium text-[var(--color-ink-2)]"
                data-testid="research-result-outcome"
              >
                {enumLabel(result.outcome_label)}
              </span>
            ) : null}
          </div>
          {/* CaseOps Shepard's-style citation treatment badge (colour + text label). */}
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <CitationTreatmentBadge
              signalColor={result.signal_color}
              label={result.signal_label}
              treatment={result.worst_treatment}
              countsByTreatment={result.treatment_counts}
              presentColors={result.present_signal_colors}
              isMixed={result.is_mixed_treatment}
              count={
                result.total_incoming_citations ||
                (result.adverse_count > 0 ? result.adverse_count : null)
              }
              compact
              href={treatmentHref}
            />
          </div>
          <h3 className="mt-1.5 text-base font-semibold text-[var(--color-ink)]">
            <Link
              href={viewerHref}
              className="underline-offset-2 hover:text-[var(--color-brand-700)] hover:underline"
            >
              {result.title}
            </Link>
          </h3>
          {result.summary ? (
            <p className="mt-1 text-xs italic text-[var(--color-mute)]">
              {result.summary}
            </p>
          ) : null}
          {result.relevance_reason ? (
            <p
              className="mt-2 rounded-[var(--radius-md)] border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
              data-testid="research-result-relevance"
            >
              {result.relevance_reason}
            </p>
          ) : null}
          {result.has_ocr_encoding_artifacts && result.text_quality_warning ? (
            <p
              className="mt-2 rounded-[var(--radius-md)] border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
              data-testid="research-result-ocr-warning"
            >
              {result.text_quality_warning}
            </p>
          ) : null}
          {isGarbledSnippet(result.snippet) ? (
            <p
              className="mt-2 rounded-[var(--radius-md)] border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
              data-testid="research-result-garbled"
            >
              The source PDF text isn&apos;t legible enough to preview here
              (low-quality OCR on the original). Open the source judgment to
              read the authoritative text.
            </p>
          ) : (
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--color-ink-2)]">
              {result.snippet}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Link
              href={viewerHref}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] underline underline-offset-2"
              data-testid={`research-read-more-${result.authority_document_id}`}
            >
              View full judgment
            </Link>
            {result.matched_terms.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {result.matched_terms.map((term) => (
                  <span
                    key={term}
                    className="inline-flex items-center rounded-full bg-[var(--color-brand-50)] px-2 py-0.5 text-xs font-medium text-[var(--color-brand-700)]"
                  >
                    {term}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-row flex-wrap gap-2 sm:flex-col">
          {hasExternalSource ? (
            <SourceAction
              action={result.source_action}
              compact
              originSurface="research"
            />
          ) : (
            <Link
              href={viewerHref}
              data-testid={`research-source-btn-${result.authority_document_id}`}
            >
              <Button size="sm" variant="outline" type="button">
                <FileText className="h-4 w-4" aria-hidden />
                Source
              </Button>
            </Link>
          )}
          {canAnnotate ? (
            <Button
              size="sm"
              variant={saved ? "secondary" : "outline"}
              disabled={saved || saving}
              onClick={onSave}
              data-testid={`research-save-${result.authority_document_id}`}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Bookmark className="h-4 w-4" aria-hidden />
              )}
              {saved ? "Saved" : "Save"}
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
