import React, { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import {
  FlatList,
  Linking,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import {
  ActionChip,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { citationSignalTone } from "../../components/citation-signal";
import { colors, fonts, radii, styles } from "../../components/theme";
import {
  CITATION_SIGNAL_META,
  CORPUS_LANGUAGES,
  formatStatuteSectionHeading,
  isStatuteSectionVerified,
  type AiResearchRepository,
  type AuthorityDocumentView,
  type AuthoritySearchResult,
  type AuthorityTreatmentSummary,
  type CitationSignalColor,
  type CourtProfile,
  type ResearchAnswerRecord,
  type ResearchCitedLine,
  type SearchMode,
  type StatuteSectionDetail,
  type StatuteSectionSummary,
} from "../../domain/ai-research";
import {
  errorStatus,
  mutationFailureMessage,
  readFailure,
} from "../../domain/repository";
import { detectResearchQueryMode } from "../../domain/research-query-mode";
import { safeHttpsUrl } from "../../domain/safe-url";
import { useResource } from "../useResource";

export type ResearchTab = "search" | "answers" | "statutes" | "courts";

function CitationSignalBadge({
  color,
  label,
}: {
  color: CitationSignalColor;
  label?: string | null;
}) {
  const spec = CITATION_SIGNAL_META[color] ?? CITATION_SIGNAL_META.grey;
  const tone = citationSignalTone(color);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingVertical: 2,
        alignSelf: "flex-start",
      }}
    >
      <View
        style={{
          width: 8,
          height: 8,
          backgroundColor: tone.dot,
        }}
      />
      <Text
        style={{
          color: tone.fg,
          fontFamily: fonts.sansSemiBold,
          fontSize: 12,
          lineHeight: 15,
        }}
      >
        {label || spec.label}
      </Text>
    </View>
  );
}

function CitedTextLine({
  line,
  bullet,
}: {
  line: ResearchCitedLine;
  bullet?: boolean;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text selectable style={styles.readingBody}>
        {bullet ? "• " : ""}
        {line.text}
      </Text>
      {line.unsupported ? (
        <StatusMarker status="warning" label="Citation pending — verify primary source" />
      ) : null}
    </View>
  );
}

function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (Object.is(value, debounced)) return undefined;
    if (typeof value === "string" && value === "") {
      setDebounced(value);
      return undefined;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, debounced, delayMs]);
  return debounced;
}

export function ResearchScreen({
  repo,
  capabilities,
  initialTab = "search",
  initialAuthorityId,
  backHandler,
}: {
  repo: AiResearchRepository;
  capabilities?: string[];
  initialTab?: ResearchTab;
  initialAuthorityId?: string;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const canUseAiAnswers = Boolean(capabilities?.includes("ai:generate"));
  const [tab, setTab] = useState<ResearchTab>(initialTab);

  // --- Authority reader sub-view (stack-based for citation trail navigation) ---
  const [authorityStack, setAuthorityStack] = useState<string[]>(() =>
    initialAuthorityId ? [initialAuthorityId] : [],
  );
  const authorityId =
    authorityStack.length > 0 ? authorityStack[authorityStack.length - 1] : null;
  const authorityReqRef = useRef(0);
  const [authorityDoc, setAuthorityDoc] = useState<AuthorityDocumentView | null>(null);
  const [authorityTreat, setAuthorityTreat] = useState<AuthorityTreatmentSummary | null>(null);
  const [loadingAuthority, setLoadingAuthority] = useState(false);
  const [authorityError, setAuthorityError] = useState<string | null>(null);
  const [pageLimit, setPageLimit] = useState(20);

  // --- Corpus search ---
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 250);
  const [submittedQuery, setSubmittedQuery] = useState("");
  const lastSearchKeyRef = useRef<string | null>(null);
  const [searchMode, setSearchMode] = useState<SearchMode>("keyword");
  const [modePinned, setModePinned] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [forumFilter, setForumFilter] = useState<string>("all");
  const [docTypeFilter, setDocTypeFilter] = useState<string>("all");
  const [languageFilter, setLanguageFilter] = useState<string>("en");
  const [searching, setSearching] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [searchResults, setSearchResults] = useState<AuthoritySearchResult[] | null>(null);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // --- Research answers ---
  const [answerQuery, setAnswerQuery] = useState("");
  const [creatingAnswer, setCreatingAnswer] = useState(false);
  const [refreshingAnswer, setRefreshingAnswer] = useState(false);
  const [activeAnswer, setActiveAnswer] = useState<ResearchAnswerRecord | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const answers = useResource(
    `research-answers:${tab}`,
    (signal) => repo.listResearchAnswers(undefined, signal),
    tab === "answers",
  );
  const answersReloadRef = useRef(answers.reload);
  answersReloadRef.current = answers.reload;

  // --- Bare Acts / Statutes ---
  const [statuteFilter, setStatuteFilter] = useState("");
  const debouncedStatuteFilter = useDebouncedValue(statuteFilter, 250);
  const [selectedStatute, setSelectedStatute] = useState<{
    id: string;
    short_name: string;
    long_name: string;
    sections: StatuteSectionSummary[];
  } | null>(null);
  const [sectionFilter, setSectionFilter] = useState("");
  const debouncedSectionFilter = useDebouncedValue(sectionFilter, 250);
  const [sectionLimit, setSectionLimit] = useState(60);
  const [sectionDetail, setSectionDetail] = useState<StatuteSectionDetail | null>(null);
  const [loadingStatute, setLoadingStatute] = useState(false);
  const [statuteError, setStatuteError] = useState<string | null>(null);
  const statutes = useResource(
    `statutes:${tab}`,
    (signal) => repo.listStatutes(signal),
    tab === "statutes",
  );

  // --- Courts ---
  const [courtForum, setCourtForum] = useState<string>("all");
  const [courtProfile, setCourtProfile] = useState<CourtProfile | null>(null);
  const [judgeLimit, setJudgeLimit] = useState(30);
  const [loadingCourt, setLoadingCourt] = useState(false);
  const [courtError, setCourtError] = useState<string | null>(null);
  const courts = useResource(
    `courts:${tab}:${courtForum}`,
    (signal) => repo.listCourts(courtForum === "all" ? undefined : courtForum, signal),
    tab === "courts",
  );

  const authorityAbortRef = useRef<AbortController | null>(null);
  const subViewEpochRef = useRef(0);
  const subViewAbortRef = useRef<AbortController | null>(null);

  const cancelSubViewRequests = useCallback(() => {
    subViewEpochRef.current += 1;
    subViewAbortRef.current?.abort();
    subViewAbortRef.current = null;
  }, []);

  const handleTabChange = useCallback(
    (nextTab: ResearchTab) => {
      cancelSubViewRequests();
      setLoadingStatute(false);
      setLoadingCourt(false);
      setRefreshingAnswer(false);
      setTab(nextTab);
    },
    [cancelSubViewRequests],
  );

  const openAuthority = useCallback((id: string) => {
    setAuthorityStack((prev) => {
      if (prev.length > 0 && prev[prev.length - 1] === id) return prev;
      return [...prev, id];
    });
  }, []);

  const popAuthority = useCallback(() => {
    setAuthorityStack((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
  }, []);

  // Unified top-bar & hardware back handling through nested sub-views & authorityStack
  useEffect(() => {
    if (!backHandler) return undefined;
    if (
      authorityStack.length > 1 ||
      (authorityStack.length === 1 && !initialAuthorityId)
    ) {
      const handleBack = () => {
        popAuthority();
        return true;
      };
      backHandler.current = handleBack;
      return () => {
        if (backHandler.current === handleBack) backHandler.current = null;
      };
    }
    if (sectionDetail) {
      const handleBack = () => {
        cancelSubViewRequests();
        setLoadingStatute(false);
        setSectionDetail(null);
        return true;
      };
      backHandler.current = handleBack;
      return () => {
        if (backHandler.current === handleBack) backHandler.current = null;
      };
    }
    if (selectedStatute) {
      const handleBack = () => {
        cancelSubViewRequests();
        setLoadingStatute(false);
        setSelectedStatute(null);
        setSectionFilter("");
        setSectionLimit(60);
        return true;
      };
      backHandler.current = handleBack;
      return () => {
        if (backHandler.current === handleBack) backHandler.current = null;
      };
    }
    if (courtProfile) {
      const handleBack = () => {
        cancelSubViewRequests();
        setLoadingCourt(false);
        setCourtProfile(null);
        setJudgeLimit(30);
        return true;
      };
      backHandler.current = handleBack;
      return () => {
        if (backHandler.current === handleBack) backHandler.current = null;
      };
    }
    if (activeAnswer) {
      const handleBack = () => {
        cancelSubViewRequests();
        setRefreshingAnswer(false);
        setAnswerError(null);
        setActiveAnswer(null);
        return true;
      };
      backHandler.current = handleBack;
      return () => {
        if (backHandler.current === handleBack) backHandler.current = null;
      };
    }
    backHandler.current = null;
    return undefined;
  }, [
    backHandler,
    authorityStack.length,
    initialAuthorityId,
    popAuthority,
    cancelSubViewRequests,
    sectionDetail,
    selectedStatute,
    courtProfile,
    activeAnswer,
  ]);

  const loadAuthority = useCallback(
    async (id: string) => {
      const seq = ++authorityReqRef.current;
      authorityAbortRef.current?.abort();
      const ctrl = new AbortController();
      authorityAbortRef.current = ctrl;
      setPageLimit(20);
      setLoadingAuthority(true);
      setAuthorityError(null);
      setAuthorityDoc(null);
      setAuthorityTreat(null);
      try {
        const [doc, treat] = await Promise.all([
          repo.authorityDocument(id, ctrl.signal),
          repo.authorityTreatments(id, ctrl.signal).catch(() => null),
        ]);
        if (authorityReqRef.current !== seq || ctrl.signal.aborted) return;
        setAuthorityDoc(doc);
        setAuthorityTreat(treat);
      } catch (err) {
        if (authorityReqRef.current !== seq || ctrl.signal.aborted) return;
        setAuthorityError(readFailure(err).message);
      } finally {
        if (authorityAbortRef.current === ctrl) {
          authorityAbortRef.current = null;
        }
        if (authorityReqRef.current === seq) {
          setLoadingAuthority(false);
        }
      }
    },
    [repo],
  );

  useEffect(() => {
    if (!initialAuthorityId) return;
    setAuthorityStack((prev) =>
      prev.length === 1 && prev[0] === initialAuthorityId
        ? prev
        : [initialAuthorityId],
    );
  }, [initialAuthorityId]);

  useEffect(() => {
    if (authorityId) {
      void loadAuthority(authorityId);
    } else {
      authorityReqRef.current += 1;
      authorityAbortRef.current?.abort();
      authorityAbortRef.current = null;
      setAuthorityDoc(null);
      setAuthorityTreat(null);
      setAuthorityError(null);
      setLoadingAuthority(false);
    }
  }, [authorityId, loadAuthority]);

  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      searchSeqRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      authorityReqRef.current += 1;
      authorityAbortRef.current?.abort();
      authorityAbortRef.current = null;
      cancelSubViewRequests();
    };
  }, [cancelSubViewRequests]);

  const openResearchAnswer = useCallback(
    async (answerId: string, isRefresh = false) => {
      cancelSubViewRequests();
      const epoch = subViewEpochRef.current;
      const ctrl = new AbortController();
      subViewAbortRef.current = ctrl;
      if (isRefresh) setRefreshingAnswer(true);
      setAnswerError(null);
      try {
        const next = await repo.getResearchAnswer(answerId, ctrl.signal);
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setActiveAnswer((prev) => {
          if (
            prev &&
            prev.id === next.id &&
            ["queued", "running"].includes(prev.status) &&
            ["completed", "failed"].includes(next.status)
          ) {
            answersReloadRef.current();
          }
          return next;
        });
      } catch (err) {
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setAnswerError(readFailure(err).message);
      } finally {
        if (subViewAbortRef.current === ctrl) {
          subViewAbortRef.current = null;
        }
        if (subViewEpochRef.current === epoch && isRefresh) {
          setRefreshingAnswer(false);
        }
      }
    },
    [cancelSubViewRequests, repo],
  );

  const openStatute = useCallback(
    async (statuteId: string) => {
      cancelSubViewRequests();
      const epoch = subViewEpochRef.current;
      const ctrl = new AbortController();
      subViewAbortRef.current = ctrl;
      setLoadingStatute(true);
      setStatuteError(null);
      setSectionLimit(60);
      try {
        const data = await repo.statuteSections(statuteId, ctrl.signal);
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setSelectedStatute({ id: statuteId, ...data });
      } catch (err) {
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setStatuteError(readFailure(err).message);
      } finally {
        if (subViewAbortRef.current === ctrl) {
          subViewAbortRef.current = null;
        }
        if (subViewEpochRef.current === epoch) {
          setLoadingStatute(false);
        }
      }
    },
    [cancelSubViewRequests, repo],
  );

  const openStatuteSection = useCallback(
    async (statuteId: string, sectionNumber: string) => {
      cancelSubViewRequests();
      const epoch = subViewEpochRef.current;
      const ctrl = new AbortController();
      subViewAbortRef.current = ctrl;
      setLoadingStatute(true);
      setStatuteError(null);
      try {
        const detail = await repo.statuteSectionDetail(
          statuteId,
          sectionNumber,
          ctrl.signal,
        );
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setSectionDetail(detail);
      } catch (err) {
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setStatuteError(readFailure(err).message);
      } finally {
        if (subViewAbortRef.current === ctrl) {
          subViewAbortRef.current = null;
        }
        if (subViewEpochRef.current === epoch) {
          setLoadingStatute(false);
        }
      }
    },
    [cancelSubViewRequests, repo],
  );

  const openCourtProfile = useCallback(
    async (courtId: string) => {
      cancelSubViewRequests();
      const epoch = subViewEpochRef.current;
      const ctrl = new AbortController();
      subViewAbortRef.current = ctrl;
      setLoadingCourt(true);
      setCourtError(null);
      setJudgeLimit(30);
      try {
        const profile = await repo.courtProfile(courtId, ctrl.signal);
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setCourtProfile(profile);
      } catch (err) {
        if (subViewEpochRef.current !== epoch || ctrl.signal.aborted) return;
        setCourtError(readFailure(err).message);
      } finally {
        if (subViewAbortRef.current === ctrl) {
          subViewAbortRef.current = null;
        }
        if (subViewEpochRef.current === epoch) {
          setLoadingCourt(false);
        }
      }
    },
    [cancelSubViewRequests, repo],
  );

  // Poll queued/running research answer safely with 5-blip transient resilience
  // and immediate stop on non-retryable 401/403/404 responses.
  useEffect(() => {
    if (!activeAnswer || !["queued", "running"].includes(activeAnswer.status)) return;
    const answerId = activeAnswer.id;
    let alive = true;
    let consecutiveErrors = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ctrl = new AbortController();

    const pollOnce = async () => {
      if (!alive || ctrl.signal.aborted) return;
      try {
        const next = await repo.getResearchAnswer(answerId, ctrl.signal);
        if (!alive || ctrl.signal.aborted) return;
        consecutiveErrors = 0;
        setAnswerError(null);
        setActiveAnswer(next);
        if (!["queued", "running"].includes(next.status)) {
          answersReloadRef.current();
          return;
        }
      } catch (err) {
        if (!alive || ctrl.signal.aborted) return;
        const status = errorStatus(err);
        if (status === 401 || status === 403 || status === 404) {
          setAnswerError(readFailure(err).message);
          return;
        }
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          setAnswerError(
            "Unable to refresh research answer status after several attempts. Pull down or reopen this answer to retry.",
          );
          return;
        }
      }
      if (alive && !ctrl.signal.aborted) {
        timer = setTimeout(() => {
          void pollOnce();
        }, 2500);
      }
    };

    timer = setTimeout(() => {
      void pollOnce();
    }, 2500);
    return () => {
      alive = false;
      clearTimeout(timer ?? undefined);
      ctrl.abort();
    };
  }, [activeAnswer?.id, activeAnswer?.status, repo]);

  const clearSearchState = useCallback(() => {
    searchSeqRef.current += 1;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    lastSearchKeyRef.current = null;
    setSubmittedQuery("");
    setSearchResults(null);
    setSearchTotal(0);
    setSearchNotice(null);
    setSearchError(null);
    setSearching(false);
    setLoadingMoreSearch(false);
    setModePinned(false);
  }, []);

  const executeSearch = useCallback(
    async (
      query: string,
      mode: SearchMode,
      forum: string,
      docType: string,
      language: string,
      offset = 0,
      append = false,
    ) => {
      const q = query.trim();
      if (!q) return;
      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      if (append) setLoadingMoreSearch(true);
      else setSearching(true);
      setSearchError(null);
      try {
        const res = await repo.searchAuthorities(
          {
            query: q,
            mode,
            forum_level: forum === "all" ? null : forum,
            document_type: docType === "all" ? null : docType,
            language,
            limit: 20,
            offset,
          },
          ctrl.signal,
        );
        if (searchSeqRef.current !== seq || ctrl.signal.aborted) return;
        setSearchResults((prev) => {
          const base = append && prev ? prev : [];
          const seen = new Set(base.map((item) => item.authority_document_id));
          const fresh = res.results.filter((item) => {
            if (seen.has(item.authority_document_id)) return false;
            seen.add(item.authority_document_id);
            return true;
          });
          return append && prev ? [...prev, ...fresh] : fresh;
        });
        setSearchTotal(res.total);
        setSearchNotice(res.coverage_notice ?? res.scope_summary);
      } catch (err) {
        if (searchSeqRef.current !== seq || ctrl.signal.aborted) return;
        setSearchError(readFailure(err).message);
      } finally {
        if (searchAbortRef.current === ctrl) {
          searchAbortRef.current = null;
        }
        if (searchSeqRef.current === seq) {
          setSearching(false);
          setLoadingMoreSearch(false);
        }
      }
    },
    [repo],
  );

  const detectedQueryMode = detectResearchQueryMode(searchQuery);
  const effectiveSearchMode: SearchMode = modePinned
    ? searchMode
    : detectedQueryMode.mode;

  // Live 250ms debounced query updates for corpus search, clearing cleanly on backspace to empty
  const prevDebouncedSearchRef = useRef(debouncedSearchQuery);
  useEffect(() => {
    const trimmed = debouncedSearchQuery.trim();
    const liveTrimmed = searchQuery.trim();
    const prevTrimmed = prevDebouncedSearchRef.current.trim();
    prevDebouncedSearchRef.current = debouncedSearchQuery;
    if (tab !== "search") return;
    if (trimmed === "" && liveTrimmed === "") {
      if (
        prevTrimmed !== "" ||
        submittedQuery !== "" ||
        searching ||
        searchResults !== null ||
        searchNotice !== null ||
        searchError !== null
      ) {
        clearSearchState();
      }
      return;
    }
    if (trimmed.length >= 2 && trimmed !== submittedQuery) {
      setSubmittedQuery(trimmed);
    }
  }, [
    debouncedSearchQuery,
    searchQuery,
    tab,
    submittedQuery,
    searching,
    searchResults,
    searchNotice,
    searchError,
    clearSearchState,
  ]);

  const runSearch = () => {
    const q = searchQuery.trim();
    if (!q) return;
    const modeForRun: SearchMode = modePinned
      ? searchMode
      : detectResearchQueryMode(q).mode;
    const key = `${q}|${modeForRun}|${forumFilter}|${docTypeFilter}|${languageFilter}`;
    lastSearchKeyRef.current = key;
    setSubmittedQuery(q);
    void executeSearch(q, modeForRun, forumFilter, docTypeFilter, languageFilter, 0, false);
  };

  // Auto-rerun when submitted query, mode, or filter chips change while a query is active
  useEffect(() => {
    if (!submittedQuery) return;
    const modeForQuery: SearchMode = modePinned
      ? searchMode
      : detectResearchQueryMode(submittedQuery).mode;
    const key = `${submittedQuery}|${modeForQuery}|${forumFilter}|${docTypeFilter}|${languageFilter}`;
    if (lastSearchKeyRef.current === key) return;
    lastSearchKeyRef.current = key;
    void executeSearch(
      submittedQuery,
      modeForQuery,
      forumFilter,
      docTypeFilter,
      languageFilter,
      0,
      false,
    );
  }, [submittedQuery, searchMode, modePinned, forumFilter, docTypeFilter, languageFilter, executeSearch]);

  const submitAnswer = async () => {
    const q = answerQuery.trim();
    if (q.length < 10 || creatingAnswer) return;
    setCreatingAnswer(true);
    setAnswerError(null);
    try {
      const created = await repo.createResearchAnswer(q);
      setActiveAnswer(created);
      setAnswerQuery("");
      answers.reload();
    } catch (err) {
      setAnswerError(mutationFailureMessage(err));
    } finally {
      setCreatingAnswer(false);
    }
  };

  // --- Sub-view: Authority Judgment Reader + 9-Color Shepard's Citator ---
  if (authorityId) {
    const visiblePages = authorityDoc ? authorityDoc.pages.slice(0, pageLimit) : [];
    const remainingPages = authorityDoc
      ? Math.max(0, authorityDoc.pages.length - visiblePages.length)
      : 0;
    const signalSpec = authorityTreat
      ? CITATION_SIGNAL_META[authorityTreat.signal_color]
      : null;

    return (
      <ScrollView testID="research-authority-detail" contentContainerStyle={styles.content}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <ActionChip
            testID="research-authority-back"
            label={
              authorityStack.length > 1
                ? "Back to previous authority"
                : "Back to results"
            }
            icon="arrow-back-outline"
            variant="outline"
            onPress={popAuthority}
          />
          {authorityStack.length > 1 ? (
            <StatusMarker
              testID="research-authority-depth"
              status="info"
              label={`Authority ${authorityStack.length}`}
            />
          ) : null}
        </View>
        {loadingAuthority ? (
          <SkeletonRows count={4} />
        ) : authorityError ? (
          <InlineBanner
            tone="danger"
            message={authorityError}
            actionLabel="Retry"
            onAction={() => void loadAuthority(authorityId)}
          />
        ) : authorityDoc ? (
          <>
            <RegisterHeader
              eyebrow={authorityDoc.court_name || formatEnumLabel(authorityDoc.forum_level)}
              title={authorityDoc.title}
              editorial
              subtitle={[
                authorityDoc.neutral_citation,
                authorityDoc.case_reference,
                authorityDoc.decision_date ? formatShortDate(authorityDoc.decision_date) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />

            {/* Full 9-color Shepard's Citator Panel */}
            {authorityTreat && signalSpec ? (
              <SurfaceCard>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Text style={styles.sectionLabel}>Citation treatment</Text>
                  <CitationSignalBadge
                    color={authorityTreat.signal_color}
                    label={authorityTreat.signal_label}
                  />
                </View>
                <Text style={[styles.body, { fontSize: 14 }]}>{signalSpec.meaning}</Text>
                <Text style={styles.label}>
                  {authorityTreat.total_incoming} incoming citation{authorityTreat.total_incoming === 1 ? "" : "s"} in corpus · {signalSpec.guidance}
                </Text>

                {authorityTreat.is_mixed && authorityTreat.present_colors.length > 0 ? (
                  <View style={styles.row}>
                    {authorityTreat.present_colors.map((c) => (
                      <CitationSignalBadge key={c} color={c} />
                    ))}
                  </View>
                ) : null}

                {authorityTreat.buckets.length > 0 ? (
                  <View style={{ gap: 8, marginTop: 4 }}>
                    {authorityTreat.buckets.map((bucket) => (
                      <View
                        key={bucket.treatment}
                        style={{
                          paddingTop: 8,
                          borderTopWidth: 1,
                          borderTopColor: colors.line,
                          gap: 6,
                        }}
                      >
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <CitationSignalBadge
                            color={bucket.signal_color}
                            label={`${formatEnumLabel(bucket.treatment)} (${bucket.count})`}
                          />
                        </View>
                        {bucket.samples.slice(0, 5).map((sample, idx) => (
                          <SurfaceCard
                            key={`${sample.citing_authority_document_id}-${idx}`}
                            testID={
                              sample.citing_authority_document_id
                                ? `citing-authority-${sample.citing_authority_document_id}`
                                : undefined
                            }
                            padding={11}
                            onPress={
                              sample.citing_authority_document_id
                                ? () => openAuthority(sample.citing_authority_document_id)
                                : undefined
                            }
                          >
                            <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14 }}>
                              {sample.citing_title || sample.citation_text}
                            </Text>
                            <Text style={styles.mono}>
                              {[
                                sample.citing_court_name,
                                sample.citing_bench_strength
                                  ? `${sample.citing_bench_strength}-judge bench`
                                  : null,
                                sample.citing_decision_date
                                  ? formatShortDate(sample.citing_decision_date)
                                  : null,
                                sample.paragraph_ref ? `Para ${sample.paragraph_ref}` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </Text>
                            {sample.evidence_text ? (
                              <Text numberOfLines={3} style={styles.muted}>
                                “{sample.evidence_text}”
                              </Text>
                            ) : null}
                          </SurfaceCard>
                        ))}
                      </View>
                    ))}
                  </View>
                ) : null}

                {authorityTreat.proposition_treatments.length > 0 ? (
                  <View style={{ gap: 6, marginTop: 4 }}>
                    <Text style={styles.sectionLabel}>Proposition-level treatment</Text>
                    {authorityTreat.proposition_treatments.slice(0, 5).map((pt, idx) => (
                      <View
                        key={idx}
                        style={{
                          padding: 10,
                          borderRadius: radii.md,
                          backgroundColor: colors.background,
                          gap: 4,
                        }}
                      >
                        <CitationSignalBadge color={pt.signal_color} label={pt.signal_label} />
                        {pt.proposition_text ? (
                          <Text style={styles.body}>{pt.proposition_text}</Text>
                        ) : null}
                        <Text style={styles.label}>
                          {[
                            pt.paragraph_ref ? `Para ${pt.paragraph_ref}` : null,
                            `${pt.citing_count} citing decision${pt.citing_count === 1 ? "" : "s"}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {authorityTreat.statutory_treatments.length > 0 ? (
                  <View style={{ gap: 6, marginTop: 4 }}>
                    <Text style={styles.sectionLabel}>Statutory impact</Text>
                    {authorityTreat.statutory_treatments.slice(0, 5).map((st, idx) => (
                      <View
                        key={idx}
                        style={{
                          padding: 10,
                          borderRadius: radii.md,
                          backgroundColor: colors.background,
                          gap: 4,
                        }}
                      >
                        <CitationSignalBadge color={st.signal_color} label={st.signal_label} />
                        <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 13.5 }}>
                          {[st.statute_name, st.section_number ? `s. ${st.section_number}` : null]
                            .filter(Boolean)
                            .join(" ")}
                        </Text>
                        <Text style={styles.label}>{formatEnumLabel(st.statutory_outcome)}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </SurfaceCard>
            ) : null}

            {authorityDoc.text_quality_warning ? (
              <InlineBanner tone="warning" message={authorityDoc.text_quality_warning} />
            ) : null}

            {authorityDoc.judges.length > 0 || authorityDoc.bench_name ? (
              <SurfaceCard>
                <Text style={styles.sectionLabel}>Bench</Text>
                <Text style={styles.body}>
                  {authorityDoc.judges.length > 0
                    ? authorityDoc.judges.join(", ")
                    : authorityDoc.bench_name}
                </Text>
              </SurfaceCard>
            ) : null}

            {authorityDoc.summary ? (
              <SurfaceCard accentColor={colors.brand}>
                <Text style={styles.sectionLabel}>Headnote / Summary</Text>
                <Text selectable style={styles.readingBody}>
                  {authorityDoc.summary}
                </Text>
              </SurfaceCard>
            ) : null}

            {authorityDoc.sections_cited.length > 0 ? (
              <SurfaceCard>
                <Text style={styles.sectionLabel}>Provisions cited</Text>
                <Text selectable style={styles.muted}>
                  {authorityDoc.sections_cited.join(" · ")}
                </Text>
              </SurfaceCard>
            ) : null}

            {authorityDoc.pages.length > 0 ? (
              <View style={{ gap: 10 }}>
                <SectionRule
                  title="Judgment text"
                  count={`${authorityDoc.pages.length} ${authorityDoc.pages.length === 1 ? "part" : "parts"}`}
                  icon="document-text-outline"
                />
                {visiblePages.map((pg, idx) => (
                  <SurfaceCard key={idx}>
                    {pg.page_number !== null ? (
                      <Text style={styles.mono}>Page {pg.page_number}</Text>
                    ) : null}
                    <Text selectable style={styles.readingBody}>
                      {pg.text}
                    </Text>
                  </SurfaceCard>
                ))}
                {remainingPages > 0 ? (
                  <ActionChip
                    label={`Show ${Math.min(20, remainingPages)} more page${Math.min(20, remainingPages) === 1 ? "" : "s"} (${remainingPages} remaining)`}
                    variant="outline"
                    fullWidth
                    onPress={() => setPageLimit((n) => n + 20)}
                  />
                ) : null}
              </View>
            ) : (
              <InlineBanner
                tone="info"
                message={
                  authorityDoc.text_withheld_reason ||
                  "Full judgment text is not stored inline for this authority."
                }
              />
            )}
          </>
        ) : null}
      </ScrollView>
    );
  }

  // --- Sub-view: Statute Section Reader (Strict Verification Gate) ---
  if (sectionDetail) {
    const verified = isStatuteSectionVerified(sectionDetail.verification_status);
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <RegisterHeader
          eyebrow={sectionDetail.statute_short_name}
          title={formatStatuteSectionHeading(
            sectionDetail.section_number,
            sectionDetail.section_label,
          )}
          editorial
          subtitle={sectionDetail.statute_long_name}
        />
        <View style={styles.row}>
          <StatusMarker status={sectionDetail.legal_status} />
          {sectionDetail.verification_status ? (
            <StatusMarker status={sectionDetail.verification_status} />
          ) : (
            <StatusMarker status="unverified" label="Unverified" />
          )}
          {sectionDetail.is_provisional ? (
            <StatusMarker status="warning" label="Provisional" />
          ) : null}
        </View>

        {sectionDetail.is_provisional ? (
          <InlineBanner
            tone="warning"
            message="Provisional statutory record — confirm against the official Gazette or India Code publication before citing."
          />
        ) : null}

        {verified ? (
          <SurfaceCard accentColor={colors.info}>
            <Text selectable style={styles.readingBody}>
              {sectionDetail.section_text ||
                "Verified statutory text is not stored inline for this provision."}
            </Text>
          </SurfaceCard>
        ) : (
          <InlineBanner
            tone="danger"
            title="Statutory text withheld pending verification"
            message={
              sectionDetail.quarantine_reason ||
              `This provision currently has status "${formatEnumLabel(sectionDetail.verification_status ?? "unverified")}". Unverified, quarantined, or retired statutory text is withheld from display. Consult the official Gazette or India Code source directly.`
            }
          />
        )}

        {sectionDetail.editorial_notes ? (
          <SurfaceCard>
            <Text style={styles.sectionLabel}>Editorial notes</Text>
            <Text selectable style={styles.body}>
              {sectionDetail.editorial_notes}
            </Text>
          </SurfaceCard>
        ) : null}

        <SurfaceCard>
          <Text style={styles.sectionLabel}>Provenance</Text>
          {sectionDetail.source_publisher || sectionDetail.issuing_body ? (
            <Text style={styles.muted}>
              {[sectionDetail.source_publisher, sectionDetail.issuing_body]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
          {sectionDetail.effective_from || sectionDetail.effective_to ? (
            <Text style={styles.mono}>
              {[
                sectionDetail.effective_from
                  ? `Effective from ${formatShortDate(sectionDetail.effective_from)}`
                  : null,
                sectionDetail.effective_to
                  ? `Until ${formatShortDate(sectionDetail.effective_to)}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
          {sectionDetail.source_reference ? (
            <Text style={styles.label}>Source: {sectionDetail.source_reference}</Text>
          ) : null}
          {(() => {
            const safeSectionUrl = safeHttpsUrl(sectionDetail.section_url);
            return safeSectionUrl ? (
              <ActionChip
                label="Open official publication"
                icon="open-outline"
                variant="outline"
                onPress={() => {
                  void Linking.openURL(safeSectionUrl).catch(() => {});
                }}
              />
            ) : null;
          })()}
        </SurfaceCard>
      </ScrollView>
    );
  }

  // --- Sub-view: Selected Statute Sections List ---
  if (selectedStatute) {
    const filteredSections = selectedStatute.sections.filter((s) => {
      const q = debouncedSectionFilter.trim().toLowerCase();
      if (!q) return true;
      return (
        s.section_number.toLowerCase().includes(q) ||
        (s.section_label ?? "").toLowerCase().includes(q)
      );
    });
    const visibleSections = filteredSections.slice(0, sectionLimit);
    const remainingSections = Math.max(0, filteredSections.length - visibleSections.length);

    return (
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <RegisterHeader
          eyebrow="Bare Act"
          title={selectedStatute.short_name}
          editorial
          subtitle={selectedStatute.long_name}
        />
        <SearchBar
          value={sectionFilter}
          onChangeText={(txt) => {
            setSectionFilter(txt);
            setSectionLimit(60);
          }}
          onClear={() => setSectionFilter("")}
          placeholder="Filter by section number or heading..."
        />
        {statuteError ? <InlineBanner tone="danger" message={statuteError} /> : null}
        {loadingStatute ? (
          <SkeletonRows count={4} />
        ) : (
          <View style={{ gap: 8 }}>
            <SectionRule title="Sections" count={filteredSections.length} icon="book-outline" />
            {visibleSections.map((sec) => {
              const verified = isStatuteSectionVerified(sec.verification_status);
              return (
                <SurfaceCard
                  key={sec.id}
                  accentColor={verified ? colors.info : colors.warning}
                  padding={12}
                  onPress={() =>
                    void openStatuteSection(selectedStatute.id, sec.section_number)
                  }
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text
                      style={[
                        styles.mono,
                        { color: colors.info, fontFamily: fonts.sansBold, flex: 1, minWidth: 0 },
                      ]}
                    >
                      {formatStatuteSectionHeading(sec.section_number)}
                    </Text>
                    <View style={styles.row}>
                      <StatusMarker status={sec.legal_status} />
                      {!verified ? (
                        <StatusMarker status={sec.verification_status ?? "unverified"} />
                      ) : null}
                    </View>
                  </View>
                  {sec.section_label ? (
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
                      {sec.section_label}
                    </Text>
                  ) : null}
                </SurfaceCard>
              );
            })}
            {remainingSections > 0 ? (
              <ActionChip
                label={`Show ${Math.min(60, remainingSections)} more sections (${remainingSections} remaining)`}
                variant="outline"
                fullWidth
                onPress={() => setSectionLimit((n) => n + 60)}
              />
            ) : null}
          </View>
        )}
      </ScrollView>
    );
  }

  // --- Sub-view: Court Profile ---
  if (courtProfile) {
    const visibleJudges = courtProfile.judges.slice(0, judgeLimit);
    const remainingJudges = Math.max(0, courtProfile.judges.length - visibleJudges.length);

    return (
      <ScrollView contentContainerStyle={styles.content}>
        <RegisterHeader
          eyebrow={formatEnumLabel(courtProfile.court.forum_level)}
          title={courtProfile.court.name}
          editorial
          subtitle={[courtProfile.court.jurisdiction, courtProfile.court.seat_city]
            .filter(Boolean)
            .join(" · ")}
        />
        <CounterStrip
          items={[
            { key: "matters", label: "Your matters", value: courtProfile.portfolio_matter_count, tone: "info" },
            { key: "authorities", label: "Judgments", value: courtProfile.authority_document_count, tone: "accent" },
            { key: "judges", label: "Judges", value: courtProfile.judges.length },
          ]}
        />
        {courtProfile.recent_authorities.length > 0 ? (
          <View style={{ gap: 8 }}>
            <SectionRule title="Recent judgments" count={courtProfile.recent_authorities.length} icon="library-outline" />
            {courtProfile.recent_authorities.map((a) => (
              <SurfaceCard
                key={a.id}
                accentColor={colors.brand}
                onPress={() => void openAuthority(a.id)}
                padding={12}
              >
                <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                  {a.title}
                </Text>
                <Text style={styles.mono}>
                  {[a.neutral_citation, a.decision_date ? formatShortDate(a.decision_date) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </SurfaceCard>
            ))}
          </View>
        ) : null}
        {courtProfile.judges.length > 0 ? (
          <View style={{ gap: 8 }}>
            <SectionRule title="Judges" count={courtProfile.judges.length} icon="people-outline" />
            {visibleJudges.map((j) => (
              <SurfaceCard key={j.id} padding={12}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    gap: 8,
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansSemiBold,
                      fontSize: 14.5,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    {j.display_name}
                  </Text>
                  <StatusMarker
                    status={j.is_active ? "active" : "inactive"}
                    label={j.is_active ? "Active" : "Former"}
                  />
                </View>
                <Text style={styles.label}>
                  {[
                    j.current_position,
                    j.mapped_authority_count > 0
                      ? `${j.mapped_authority_count} mapped judgment${j.mapped_authority_count === 1 ? "" : "s"}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </SurfaceCard>
            ))}
            {remainingJudges > 0 ? (
              <ActionChip
                label={`Show ${Math.min(30, remainingJudges)} more judges (${remainingJudges} remaining)`}
                variant="outline"
                fullWidth
                onPress={() => setJudgeLimit((n) => n + 30)}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    );
  }

  // --- Sub-view: Active AI Research Answer Detail ---
  if (activeAnswer) {
    return (
      <ScrollView
        testID="research-answer-detail"
        refreshControl={
          <RefreshControl
            refreshing={refreshingAnswer}
            onRefresh={() => void openResearchAnswer(activeAnswer.id, true)}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={styles.content}
      >
        <RegisterHeader
          eyebrow="Grounded Research Memo"
          title={activeAnswer.query}
          editorial
          subtitle={[
            formatShortDate(activeAnswer.created_at),
            activeAnswer.law_checked_as_of
              ? `Law checked as of ${formatShortDate(activeAnswer.law_checked_as_of)}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <View style={styles.row}>
          <StatusMarker status={activeAnswer.status} />
          {["queued", "running"].includes(activeAnswer.status) ? (
            <ActionChip
              testID="research-answer-refresh-btn"
              label={refreshingAnswer ? "Refreshing..." : "Refresh status"}
              icon="refresh-outline"
              variant="outline"
              disabled={refreshingAnswer}
              onPress={() => void openResearchAnswer(activeAnswer.id, true)}
            />
          ) : null}
        </View>
        {answerError ? (
          <InlineBanner
            testID="research-answer-detail-error"
            tone="danger"
            message={answerError}
            actionLabel="Retry"
            onAction={() => void openResearchAnswer(activeAnswer.id, true)}
          />
        ) : null}
        <InlineBanner
          tone="accent"
          message={
            activeAnswer.disclaimer ||
            "AI-synthesized legal research requires lawyer verification against primary sources before filing or advising."
          }
        />
        {activeAnswer.facts_insufficient ? (
          <InlineBanner
            tone="warning"
            title="Additional facts needed"
            message="This question lacked key facts for a complete legal opinion. Review the missing facts below."
          />
        ) : null}
        {["queued", "running"].includes(activeAnswer.status) ? (
          <SkeletonRows count={3} />
        ) : null}
        {activeAnswer.message ? (
          <InlineBanner tone="warning" message={activeAnswer.message} />
        ) : null}

        {activeAnswer.short_answer ? (
          <SurfaceCard accentColor={colors.brand}>
            <Text style={styles.sectionLabel}>Short answer</Text>
            <CitedTextLine line={activeAnswer.short_answer} />
          </SurfaceCard>
        ) : null}

        {activeAnswer.key_points.length > 0 ? (
          <SurfaceCard>
            <Text style={styles.sectionLabel}>Key points</Text>
            <View style={{ gap: 8 }}>
              {activeAnswer.key_points.map((pt, idx) => (
                <CitedTextLine key={idx} line={pt} bullet />
              ))}
            </View>
          </SurfaceCard>
        ) : null}

        {activeAnswer.sections.map((sec, idx) => (
          <SurfaceCard key={idx}>
            <Text style={styles.heading}>{sec.heading}</Text>
            <View style={{ gap: 10 }}>
              {sec.paragraphs.map((p, pi) => (
                <CitedTextLine key={`p-${pi}`} line={p} />
              ))}
              {sec.steps.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={styles.sectionLabel}>Procedural steps</Text>
                  {sec.steps.map((st, si) => (
                    <CitedTextLine key={`s-${si}`} line={st} bullet />
                  ))}
                </View>
              ) : null}
              {sec.timeline.length > 0 ? (
                <View style={{ gap: 8 }}>
                  <Text style={styles.sectionLabel}>Limitation / Timeline</Text>
                  {sec.timeline.map((row, ti) => (
                    <View
                      key={`t-${ti}`}
                      style={{
                        padding: 10,
                        borderRadius: radii.md,
                        backgroundColor: colors.background,
                        gap: 4,
                      }}
                    >
                      <Text style={[styles.mono, { fontFamily: fonts.sansBold, fontVariant: ["tabular-nums"], color: colors.brand }]}>
                        {[row.period, row.starts ? `From: ${row.starts}` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                      <CitedTextLine line={row.detail} />
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          </SurfaceCard>
        ))}

        {activeAnswer.missing_facts.length > 0 ? (
          <SurfaceCard accentColor={colors.warning}>
            <Text style={styles.sectionLabel}>Missing facts to confirm</Text>
            {activeAnswer.missing_facts.map((fact, idx) => (
              <Text key={idx} style={styles.body}>
                • {fact}
              </Text>
            ))}
          </SurfaceCard>
        ) : null}

        {activeAnswer.assumptions.length > 0 ? (
          <SurfaceCard>
            <Text style={styles.sectionLabel}>Assumptions</Text>
            {activeAnswer.assumptions.map((item, idx) => (
              <Text key={idx} style={styles.muted}>
                • {item}
              </Text>
            ))}
          </SurfaceCard>
        ) : null}

        {activeAnswer.coverage_gaps.length > 0 ? (
          <InlineBanner
            tone="warning"
            title="Corpus coverage notes"
            message={activeAnswer.coverage_gaps.join(" · ")}
          />
        ) : null}

        {activeAnswer.suggestions.length > 0 ? (
          <SurfaceCard>
            <Text style={styles.sectionLabel}>Suggested follow-up research</Text>
            <View style={styles.row}>
              {activeAnswer.suggestions.slice(0, 4).map((sug, idx) => (
                <ActionChip
                  key={idx}
                  label={sug}
                  variant="outline"
                  onPress={() => {
                    setActiveAnswer(null);
                    setAnswerQuery(sug);
                    setTab("answers");
                  }}
                />
              ))}
            </View>
          </SurfaceCard>
        ) : null}

        {activeAnswer.authorities.length > 0 ? (
          <View style={{ gap: 8 }}>
            <SectionRule
              title="Cited authorities"
              count={activeAnswer.authorities.length}
              icon="library-outline"
            />
            {activeAnswer.authorities.map((a, idx) => (
              <SurfaceCard
                key={`${a.source_id ?? idx}-${idx}`}
                accentColor={
                  a.repealed || a.adverse_count > 0
                    ? colors.danger
                    : a.disposition === "contrary"
                      ? colors.warning
                      : colors.brand
                }
                padding={13}
                onPress={
                  a.kind === "judgment" && a.source_id
                    ? () => void openAuthority(a.source_id!)
                    : undefined
                }
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    gap: 8,
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                  }}
                >
                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansBold,
                      fontSize: 15,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    {a.source_number !== null ? `[${a.source_number}] ` : ""}
                    {a.title}
                  </Text>
                  <StatusMarker status={a.disposition} />
                </View>
                <Text style={styles.mono}>
                  {[
                    a.citation,
                    a.court,
                    a.decision_date ? formatShortDate(a.decision_date) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {a.repealed || a.adverse_count > 0 ? (
                  <View style={styles.row}>
                    {a.repealed ? <StatusMarker status="repealed" label="Repealed" /> : null}
                    {a.adverse_count > 0 ? (
                      <CitationSignalBadge
                        color="red"
                        label={
                          a.worst_treatment
                            ? `${formatEnumLabel(a.worst_treatment)} (${a.adverse_count})`
                            : `Adverse treatment (${a.adverse_count})`
                        }
                      />
                    ) : null}
                  </View>
                ) : null}
                {a.proposition || a.relevance ? (
                  <Text style={styles.body}>{a.proposition || a.relevance}</Text>
                ) : null}
                {a.passage ? (
                  <View
                    style={{
                      padding: 10,
                      borderRadius: radii.md,
                      backgroundColor: colors.background,
                      gap: 4,
                    }}
                  >
                    <Text selectable style={[styles.readingBody, { fontSize: 15, lineHeight: 23 }]}>
                      “{a.passage}”
                    </Text>
                    <Text style={styles.label}>
                      {[
                        a.paragraph ? `Para ${a.paragraph}` : null,
                        a.passage_verified ? "Verified passage" : "Unverified excerpt",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                ) : null}
              </SurfaceCard>
            ))}
          </View>
        ) : null}
      </ScrollView>
    );
  }

  const researchHeaderAndTabs = (
    <View style={{ gap: 14 }}>
      <RegisterHeader
        testID="screen-research"
        title="Research"
        subtitle="Judgments, answers, bare acts, and Indian courts."
      />

      <HorizontalTabStrip
        value={tab}
        onChange={handleTabChange}
        tabs={[
          { value: "search", label: "Authorities", testID: "research-tab-search" },
          { value: "answers", label: "Answers", testID: "research-tab-answers" },
          { value: "statutes", label: "Bare acts", testID: "research-tab-statutes" },
          { value: "courts", label: "Courts", testID: "research-tab-courts" },
        ]}
      />
    </View>
  );

  if (tab === "search") {
    const activeFilterCount =
      (modePinned ? 1 : 0) +
      (forumFilter !== "all" ? 1 : 0) +
      (docTypeFilter !== "all" ? 1 : 0) +
      (languageFilter !== "en" ? 1 : 0);

    const searchHeader = (
      <View style={{ gap: 12 }}>
        {researchHeaderAndTabs}
        <SearchBar
          testID="research-search-input"
          submitTestID="research-search-submit"
          clearTestID="research-search-clear"
          value={searchQuery}
          onChangeText={setSearchQuery}
          onSubmit={runSearch}
          onClear={() => {
            setSearchQuery("");
            clearSearchState();
          }}
          placeholder="Search case law, citations (AIR 1973 SC 1461), parties (X v. Y), or sections..."
        />
        {!modePinned && detectedQueryMode.detected ? (
          <View
            testID="research-auto-mode-hint"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <Text style={styles.muted}>
              Recognised as {detectedQueryMode.label}
            </Text>
            <ActionChip
              testID="research-auto-mode-use-keyword"
              label="Search as keyword"
              variant="outline"
              onPress={() => {
                setSearchMode("keyword");
                setModePinned(true);
              }}
            />
          </View>
        ) : null}
        <View style={styles.row}>
          <ActionChip
            testID="research-filters-toggle"
            label={activeFilterCount > 0 ? `Filters (${activeFilterCount})` : "Filters"}
            icon="options-outline"
            variant={filtersOpen || activeFilterCount > 0 ? "secondary" : "outline"}
            onPress={() => setFiltersOpen((prev) => !prev)}
          />
          {activeFilterCount > 0 ? (
            <ActionChip
              testID="research-filters-reset"
              label="Reset"
              variant="outline"
              onPress={() => {
                setSearchMode("keyword");
                setModePinned(false);
                setForumFilter("all");
                setDocTypeFilter("all");
                setLanguageFilter("en");
              }}
            />
          ) : null}
        </View>
        {filtersOpen ? (
          <View testID="research-filters-drawer" style={{ gap: 10 }}>
            <FilterChipRow<SearchMode>
              value={effectiveSearchMode}
              onChange={(nextMode) => {
                setSearchMode(nextMode);
                setModePinned(true);
              }}
              options={[
                { value: "keyword", label: "Keyword" },
                { value: "contextual", label: "Contextual" },
                { value: "exact_citation", label: "Citation" },
                { value: "act_section", label: "Act / Section" },
                { value: "party", label: "Party" },
                { value: "court", label: "Court" },
                { value: "judge", label: "Judge" },
              ]}
            />
            <FilterChipRow
              value={forumFilter}
              onChange={setForumFilter}
              options={[
                { value: "all", label: "All courts" },
                { value: "supreme_court", label: "Supreme Court" },
                { value: "high_court", label: "High Courts" },
                { value: "tribunal", label: "Tribunals" },
                { value: "lower_court", label: "District" },
              ]}
            />
            <FilterChipRow
              value={docTypeFilter}
              onChange={setDocTypeFilter}
              options={[
                { value: "all", label: "All types" },
                { value: "judgment", label: "Judgments" },
                { value: "order", label: "Orders" },
              ]}
            />
            <FilterChipRow
              value={languageFilter}
              onChange={setLanguageFilter}
              options={CORPUS_LANGUAGES.map((l) => ({ value: l.value, label: l.label }))}
            />
          </View>
        ) : null}
        {searchError ? (
          <InlineBanner
            tone="danger"
            message={searchError}
            actionLabel="Retry"
            onAction={() => {
              lastSearchKeyRef.current = null;
              runSearch();
            }}
          />
        ) : null}
        {searchNotice ? <InlineBanner tone="info" message={searchNotice} /> : null}
        {searching ? (
          <SkeletonRows count={4} />
        ) : searchResults && searchResults.length > 0 ? (
          <SectionRule
            title="Authorities"
            count={`${searchResults.length} of ${searchTotal}`}
            icon="library-outline"
          />
        ) : null}
      </View>
    );

    return (
      <FlatList<AuthoritySearchResult>
        testID="research-results-list"
        data={!searching && searchResults ? searchResults : []}
        keyExtractor={(res) => res.authority_document_id}
        initialNumToRender={12}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        ListHeaderComponent={searchHeader}
        ListEmptyComponent={
          searching ? undefined : searchResults === null ? (
            <Empty
              icon="library-outline"
              title="Search verified judgments"
              message="Enter a legal proposition, party name, neutral citation, judge, or statutory provision to search CaseOps's indexed Indian court corpus."
            />
          ) : (
            <Empty
              icon="search-outline"
              title="No matching authorities"
              message="Try broader terms, switch to Contextual mode, or broaden the court/language filter."
            />
          )
        }
        ListFooterComponent={
          !searching && searchResults && searchResults.length < searchTotal ? (
            <ActionChip
              testID="research-load-more"
              label={loadingMoreSearch ? "Loading..." : "Load more authorities"}
              variant="outline"
              fullWidth
              disabled={loadingMoreSearch}
              onPress={() => {
                if (loadingMoreSearch || searching) return;
                void executeSearch(
                  submittedQuery,
                  modePinned ? searchMode : detectResearchQueryMode(submittedQuery).mode,
                  forumFilter,
                  docTypeFilter,
                  languageFilter,
                  searchResults.length,
                  true,
                );
              }}
            />
          ) : undefined
        }
        renderItem={({ item: res }) => {
          const spec = CITATION_SIGNAL_META[res.signal_color] ?? CITATION_SIGNAL_META.grey;
          return (
            <SurfaceCard
              testID={`authority-result-${res.authority_document_id}`}
              onPress={() => openAuthority(res.authority_document_id)}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  gap: 8,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <Text style={[styles.sectionLabel, { color: colors.brand, flex: 1, minWidth: 0 }]}>
                  {res.court_name}
                </Text>
                <CitationSignalBadge
                  color={res.signal_color}
                  label={res.signal_label}
                />
              </View>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 16.5, lineHeight: 22 }}>
                {res.title}
              </Text>
              <Text style={styles.mono}>
                {[
                  res.neutral_citation,
                  res.case_reference,
                  res.decision_date ? formatShortDate(res.decision_date) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {res.snippet || res.summary ? (
                <Text numberOfLines={3} style={styles.muted}>
                  {res.snippet || res.summary}
                </Text>
              ) : null}
            </SurfaceCard>
          );
        }}
      />
    );
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            (tab === "answers" && answers.resource.state === "loading") ||
            (tab === "statutes" && statutes.resource.state === "loading") ||
            (tab === "courts" && courts.resource.state === "loading")
          }
          onRefresh={() => {
            if (tab === "answers") answers.reload();
            if (tab === "statutes") statutes.reload();
            if (tab === "courts") courts.reload();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      {researchHeaderAndTabs}

      {tab === "answers" ? (
        <View style={{ gap: 12 }}>
          {canUseAiAnswers ? (
            <SurfaceCard accentColor={colors.brand}>
              <FocusedInput
                label="Ask a legal research question"
                value={answerQuery}
                onChangeText={setAnswerQuery}
                placeholder="e.g., Limitation period for filing an application under Section 34 of the Arbitration and Conciliation Act..."
                multiline
                numberOfLines={4}
              />
              <ActionChip
                label={creatingAnswer ? "Preparing memo..." : "Generate grounded answer"}
                icon="sparkles-outline"
                variant="primary"
                disabled={creatingAnswer || answerQuery.trim().length < 10}
                onPress={() => void submitAnswer()}
              />
            </SurfaceCard>
          ) : (
            <InlineBanner
              tone="info"
              message="AI research synthesis requires AI access in this workspace. You can browse saved research memos below."
            />
          )}
          {answerError ? (
            <InlineBanner
              testID="research-answer-error"
              tone="danger"
              message={answerError}
            />
          ) : null}
          {answers.resource.state === "loading" ? (
            <SkeletonRows count={3} />
          ) : answers.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              message={answers.resource.error.message}
              actionLabel="Retry"
              onAction={answers.reload}
            />
          ) : answers.resource.data.length === 0 ? (
            <Empty
              icon="document-text-outline"
              title="No research memos yet"
              message="Submit a legal question above (at least 10 characters) to synthesize a citation-backed research memo."
            />
          ) : (
            <View style={{ gap: 8 }}>
              <SectionRule
                title="Recent research answers"
                count={answers.resource.data.length}
                icon="document-text-outline"
              />
              {answers.resource.data.map((item) => (
                <SurfaceCard
                  key={item.id}
                  testID={`research-answer-card-${item.id}`}
                  accentColor={colors.brand}
                  onPress={() => void openResearchAnswer(item.id)}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.mono, { flex: 1, minWidth: 0 }]}>{formatShortDate(item.created_at)}</Text>
                    <StatusMarker status={item.status} />
                  </View>
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                    {item.query}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      ) : tab === "statutes" ? (
        <View style={{ gap: 12 }}>
          <SearchBar
            value={statuteFilter}
            onChangeText={setStatuteFilter}
            onClear={() => setStatuteFilter("")}
            placeholder="Filter bare acts by short or full name..."
          />
          {statuteError ? <InlineBanner tone="danger" message={statuteError} /> : null}
          {statutes.resource.state === "loading" || loadingStatute ? (
            <SkeletonRows count={4} />
          ) : statutes.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              message={statutes.resource.error.message}
              actionLabel="Retry"
              onAction={statutes.reload}
            />
          ) : (
            (() => {
              const q = debouncedStatuteFilter.trim().toLowerCase();
              const list = statutes.resource.data.statutes.filter(
                (s) =>
                  !q ||
                  s.short_name.toLowerCase().includes(q) ||
                  s.long_name.toLowerCase().includes(q),
              );
              return list.length === 0 ? (
                <Empty
                  icon="book-outline"
                  title="No matching bare acts"
                  message="Clear or broaden your filter to view available statutes."
                />
              ) : (
                <View style={{ gap: 8 }}>
                  <SectionRule
                    title="Bare acts catalog"
                    count={list.length}
                    icon="book-outline"
                  />
                  {list.map((st) => (
                    <SurfaceCard
                      key={st.id}
                      testID={`research-statute-card-${st.id}`}
                      accentColor={colors.info}
                      onPress={() => void openStatute(st.id)}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansBold,
                            fontSize: 15.5,
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          {st.short_name}
                        </Text>
                        <StatusMarker status={st.legal_status} />
                      </View>
                      <Text style={styles.muted}>{st.long_name}</Text>
                      <Text style={styles.mono}>
                        {[
                          st.enacted_year ? `Enacted ${st.enacted_year}` : null,
                          `${st.section_count} verified sections`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </SurfaceCard>
                  ))}
                </View>
              );
            })()
          )}
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <FilterChipRow
            value={courtForum}
            onChange={setCourtForum}
            options={[
              { value: "all", label: "All" },
              { value: "supreme_court", label: "Supreme Court" },
              { value: "high_court", label: "High Courts" },
              { value: "tribunal", label: "Tribunals" },
              { value: "lower_court", label: "District" },
            ]}
          />
          {courtError ? <InlineBanner tone="danger" message={courtError} /> : null}
          {courts.resource.state === "loading" || loadingCourt ? (
            <SkeletonRows count={4} />
          ) : courts.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              message={courts.resource.error.message}
              actionLabel="Retry"
              onAction={courts.reload}
            />
          ) : courts.resource.data.length === 0 ? (
            <Empty
              icon="business-outline"
              title="No courts listed"
              message="Switch the forum filter to browse other Indian courts."
            />
          ) : (
            <View style={{ gap: 8 }}>
              <SectionRule
                title="Indian courts"
                count={courts.resource.data.length}
                icon="business-outline"
              />
              {courts.resource.data.map((c) => (
                <SurfaceCard
                  key={c.id}
                  testID={`research-court-card-${c.id}`}
                  accentColor={colors.inkSecondary}
                  onPress={() => void openCourtProfile(c.id)}
                >
                  <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
                    {c.name}
                  </Text>
                  <Text style={styles.muted}>
                    {[formatEnumLabel(c.forum_level), c.jurisdiction, c.seat_city]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </SurfaceCard>
              ))}
            </View>
          )}
        </View>
      )}
    </ScrollView>
  );
}
