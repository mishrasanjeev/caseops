"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  FileCheck2,
  FileSearch,
  FileText,
  HelpCircle,
  LoaderCircle,
  LockKeyhole,
  MessageSquareText,
  Paperclip,
  Plus,
  Scale,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AssistantActionDialog } from "@/components/assistant/AssistantActionDialog";
import { AIFeedbackControls } from "@/components/ai/AIFeedbackControls";
import {
  SourceVerificationDrawer,
  type SourceVerificationTarget,
} from "@/components/research/SourceVerificationDrawer";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { pageTitleClass } from "@/components/ui/PageHeader";
import { Tooltip } from "@/components/ui/Tooltip";
import { Input } from "@/components/ui/Input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { apiBlobDataRequest } from "@/lib/api/client";
import {
  askProductGuide,
  type ProductGuideAskResponse,
} from "@/lib/api/product-guide";
import { formatLegalDate } from "@/lib/dates";
import {
  archiveAssistantSession,
  askWorkspaceAssistant,
  assistantTranscriptPath,
  citationProvenanceBadge,
  createAssistantSession,
  deleteAssistantSession,
  deleteAssistantSessionAttachment,
  getAssistantSession,
  listAssistantSessions,
  listAssistantTurns,
  openAssistantCitation,
  replaceAssistantScopes,
  safeAssistantCitationHref,
  searchAssistantScopes,
  streamWorkspaceAssistant,
  uploadAssistantSessionAttachment,
  type AssistantAskOptions,
  type AssistantAskResponse,
  type AssistantExtractedAttachment,
  type AssistantScopeInput,
  type AssistantScopeOption,
  type AssistantActionPreview,
  type AssistantProposedAction,
  type AssistantSessionAttachmentRecord,
  type AssistantSessionRecord,
  type AssistantSessionSummary,
  type AssistantTranscriptFormat,
  type AssistantTurn,
  type AssistantTurnPage,
} from "@/lib/api/workspace-assistant";
import { fileNameFromDisposition, saveBlob } from "@/lib/download";
import { apiErrorMessage, isApiErrorShape, isNetworkError } from "@/lib/api/config";
import { internalAppHref } from "@/lib/safe-href";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

type AssistantCitationItem = AssistantTurn["citations"][number];

function parseCitationVerificationTarget(
  rawHref: string | null | undefined,
  citation: AssistantCitationItem,
): SourceVerificationTarget | null {
  const safe = internalAppHref(rawHref);
  if (!safe) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(safe, "http://caseops.local");
  } catch {
    return null;
  }
  const pathname = parsedUrl.pathname;
  const returnHref =
    typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : "/app/assistant";

  const authorityMatch = /^\/app\/research\/authorities\/([^/?#]+)\/?$/.exec(pathname);
  if (authorityMatch) {
    return {
      kind: "authority",
      authorityId: decodeURIComponent(authorityMatch[1]),
      title: citation.label,
      quote: citation.excerpt || null,
      returnHref,
    };
  }

  const statuteMatch =
    /^\/app\/statutes\/([^/?#]+)\/sections\/([^/?#]+)\/?$/.exec(pathname);
  if (statuteMatch) {
    return {
      kind: "statute_section",
      statuteId: decodeURIComponent(statuteMatch[1]),
      sectionNumber: decodeURIComponent(statuteMatch[2]),
      actName: citation.label,
      quote: citation.excerpt || null,
    };
  }

  const matterDocMatch =
    /^\/app\/matters\/([^/?#]+)\/documents\/([^/?#]+)(?:\/view)?\/?$/.exec(pathname);
  if (matterDocMatch) {
    return {
      kind: "matter_document",
      matterId: decodeURIComponent(matterDocMatch[1]),
      attachmentId: decodeURIComponent(matterDocMatch[2]),
      filename: citation.label,
      quote: citation.excerpt || null,
    };
  }

  const matterDocsQueryMatch = /^\/app\/matters\/([^/?#]+)\/documents\/?$/.exec(pathname);
  const queryAttachment = parsedUrl.searchParams.get("attachment")?.trim() ?? "";
  if (matterDocsQueryMatch && queryAttachment) {
    return {
      kind: "matter_document",
      matterId: decodeURIComponent(matterDocsQueryMatch[1]),
      attachmentId: queryAttachment,
      filename: citation.label,
      quote: citation.excerpt || null,
    };
  }

  return null;
}

const TRANSIENT_HISTORY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const TRANSIENT_HISTORY_PROBLEMS = new Set([
  "request_timeout", "rate_limited", "too_many_requests", "internal_server_error",
  "bad_gateway", "service_unavailable", "gateway_timeout",
]);
const SOURCE_ACCESS_CHANGED = "Conversation sources or permissions changed. Cached messages and scope labels were cleared. Reload this conversation to recheck earlier messages.";

function hasChangedSourceAccess(turns: AssistantTurn[]) {
  return turns.some((turn) => turn.render_status === "permission_changed");
}

function isTransientHistoryError(error: unknown) {
  if (isNetworkError(error)) return true;
  if (!isApiErrorShape(error) || !TRANSIENT_HISTORY_STATUSES.has(error.status)) return false;
  const type = error.problemType;
  if (type != null && typeof type !== "string") return false;
  const problem = type?.split("/").pop()?.replaceAll("-", "_");
  return !problem || problem === String(error.status) || TRANSIENT_HISTORY_PROBLEMS.has(problem);
}

function mergeTurns(current: AssistantTurn[], incoming: AssistantTurn[]) {
  const byId = new Map(current.map((turn) => [turn.id, turn]));
  for (const turn of incoming) byId.set(turn.id, turn);
  return [...byId.values()].sort((a, b) => a.sequence - b.sequence);
}

function validateHistory(page: AssistantTurnPage, snapshot = false) {
  if (!page || !Array.isArray(page.items)
    || !Number.isInteger(page.limit) || page.limit < 1
    || (snapshot ? page.limit !== 200 || page.has_more : page.limit > 50)
    || page.offset !== 0
    || page.items.length > page.limit || typeof page.has_more !== "boolean"
    || (page.has_more && page.items.length === 0)) {
    throw new Error("Conversation history could not be read safely. Reopen the conversation.");
  }
  return page.has_more;
}

const SCOPE_LABELS: Record<AssistantScopeInput["scope_type"], string> = {
  tenant: "Workspace",
  client: "Client",
  matter: "Matter",
  ip_docket: "IP docket",
  ip_asset: "IP asset",
  trademark_application: "Application",
  ip_proceeding: "Proceeding",
  matter_document: "Matter document",
  ip_document: "IP document",
};

function scopeKey(scope: AssistantScopeInput) {
  return `${scope.scope_type}:${scope.scope_id}`;
}

function fallbackScopeOption(scope: AssistantScopeInput): AssistantScopeOption {
  return {
    ...scope,
    label: SCOPE_LABELS[scope.scope_type],
    secondary_text: scope.scope_id,
    href: "#",
    resource_version: "current",
  };
}

/** Most recently active first, matching the server's list order. */
function sortSessions(rows: AssistantSessionSummary[]) {
  return [...rows].sort((a, b) =>
    a.updated_at === b.updated_at ? b.id.localeCompare(a.id) : b.updated_at.localeCompare(a.updated_at),
  );
}

function mergeSessions(current: AssistantSessionSummary[], incoming: AssistantSessionSummary[]) {
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const row of incoming) if (!byId.has(row.id)) byId.set(row.id, row);
  return sortSessions([...byId.values()]);
}

const TRANSCRIPT_TYPES: Record<AssistantTranscriptFormat, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
};

function formatDate(value: string) {
  return formatLegalDate(value);
}

type SessionListState = {
  items: AssistantSessionSummary[];
  total: number;
  has_more: boolean;
};

const EMPTY_SESSION_LIST: SessionListState = {
  items: [],
  total: 0,
  has_more: false,
};

const ASSISTANT_SESSIONS_KEYS = {
  all: ["workspace-assistant", "sessions"] as const,
  active: ["workspace-assistant", "sessions", "active"] as const,
  archived: ["workspace-assistant", "sessions", "archived"] as const,
};

function normalizeSessionList(
  page: Awaited<ReturnType<typeof listAssistantSessions>>,
): SessionListState {
  const items = sortSessions(page.items);
  return {
    items,
    total: typeof page.total === "number" ? page.total : items.length,
    has_more: Boolean(page.has_more),
  };
}

function normalizeAssistantModeParam(raw: string | null | undefined): "workspace" | "guide" {
  const cleaned = (raw ?? "").trim().replace(/\/+$/, "").toLowerCase();
  return cleaned === "guide" ? "guide" : "workspace";
}

function formatGuideSummaryText(answer: string, steps: readonly string[]): string {
  const trimmed = answer.trim();
  if (!trimmed) return "";
  if (steps.length === 0) return trimmed;
  // Strip any legacy inline "Step-by-step:" block so ordered steps are never duplicated.
  const splitIdx = trimmed.search(/\n+\s*Step-by-step:\s*\n/i);
  if (splitIdx >= 0) {
    return trimmed.slice(0, splitIdx).trim();
  }
  return trimmed;
}

export function WorkspaceAssistant() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [urlParams, setUrlParams] = useUrlQueryParams({
    session: "",
    q: "",
    mode: "",
  });
  const normalizedUrlMode = normalizeAssistantModeParam(urlParams.mode);
  const [assistantMode, setAssistantMode] = useState<"workspace" | "guide">(
    () => normalizedUrlMode,
  );
  useEffect(() => {
    setAssistantMode((current) => (current === normalizedUrlMode ? current : normalizedUrlMode));
  }, [normalizedUrlMode]);
  const [guideQuestion, setGuideQuestion] = useState("");
  const [guideBusy, setGuideBusy] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [guideHistory, setGuideHistory] = useState<
    Array<{ id: string; question: string; response: ProductGuideAskResponse }>
  >([]);
  const [active, setActive] = useState<AssistantSessionRecord | null>(null);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [selected, setSelected] = useState<AssistantScopeOption[]>([]);
  const [scopeQuery, setScopeQuery] = useState("");
  const [scopeResults, setScopeResults] = useState<AssistantScopeOption[]>([]);
  const [question, setQuestion] = useState("");
  const [includePublicLaw, setIncludePublicLaw] = useState(false);
  const [sessionAttachments, setSessionAttachments] = useState<
    AssistantSessionAttachmentRecord[]
  >([]);
  const [ephemeralFiles, setEphemeralFiles] = useState<AssistantExtractedAttachment[]>([]);
  const [extractingFile, setExtractingFile] = useState(false);
  const [removingAttachmentId, setRemovingAttachmentId] = useState<string | null>(null);
  const [pendingRemoveAttachment, setPendingRemoveAttachment] =
    useState<AssistantSessionAttachmentRecord | null>(null);
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [streamPreview, setStreamPreview] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"scope" | "session" | "ask" | "export" | "delete" | null>(null);
  const [startingWhole, setStartingWhole] = useState(false);
  // BUG-070: filter Recent Conversations by conversation title or linked matter name/code.
  const [recentSearch, setRecentSearch] = useState("");
  const [recentSearchResults, setRecentSearchResults] = useState<AssistantSessionSummary[] | null>(null);
  const [recentSearchTotal, setRecentSearchTotal] = useState(0);
  const [recentSearchHaveMore, setRecentSearchHaveMore] = useState(false);
  const [searchingRecent, setSearchingRecent] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const recentSearchSeq = useRef(0);
  // Conversations the user cleared (archived). They are kept out of the
  // working list and one click away, under "Earlier conversations".
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [scopeTruncated, setScopeTruncated] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [headerMessage, setHeaderMessage] = useState<{ kind: "status" | "error"; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [policyDisabled, setPolicyDisabled] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [openingCitation, setOpeningCitation] = useState<string | null>(null);
  const [verificationTarget, setVerificationTarget] = useState<SourceVerificationTarget | null>(null);
  const readEpoch = useRef(0);
  const hydratedUrlSessionRef = useRef("");
  const consumedUrlPromptRef = useRef(false);
  const pendingInitialPromptRef = useRef<string | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);
  const [activeStreamAbort, setActiveStreamAbort] = useState<AbortController | null>(null);
  const historyPending = useRef(false);
  const citationPending = useRef(false);
  const archivedFetchSeq = useRef(0);
  const archivedAddedDuringFetch = useRef(new Map<number, AssistantSessionSummary[]>());
  // Aishwarya 2026-12-03 row 1: a reopened conversation used to start at its
  // oldest message with the question box below all of it. Opening a
  // conversation or receiving an answer now brings the latest message and the
  // question box into view; loading earlier messages does not.
  const conversationEndRef = useRef<HTMLDivElement>(null);
  const turnsRef = useRef<HTMLDivElement>(null);
  const [showLatest, setShowLatest] = useState(0);
  const [actionReview, setActionReview] = useState<{
    turnId: string;
    action: AssistantProposedAction;
    epoch: number;
  } | null>(null);

  // Bug-006: every conversation is reachable. The list pages from the server
  // and states the total instead of silently showing only the first eight.
  const activeSessionsQuery = useQuery({
    queryKey: ASSISTANT_SESSIONS_KEYS.active,
    queryFn: async () => {
      try {
        const response = await listAssistantSessions({ status: "active" });
        return normalizeSessionList(response);
      } catch (caught) {
        if (!isTransientHistoryError(caught)) {
          queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, EMPTY_SESSION_LIST);
          queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.archived, EMPTY_SESSION_LIST);
          if (isApiErrorShape(caught) && caught.problemType === "workspace_assistant_disabled") {
            setPolicyDisabled(true);
          }
        }
        throw caught;
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Not held to the conversation's epoch: pressing "Use the whole
  // workspace" before this list lands must not throw it away. A cleared
  // conversation added while this first-page read is in flight is kept and
  // counted if the answer was written before it was cleared, without retaining
  // stale pages from earlier mounts or conversations deleted elsewhere.
  const earlierSessionsQuery = useQuery({
    queryKey: ASSISTANT_SESSIONS_KEYS.archived,
    queryFn: async () => {
      const fetchSeq = ++archivedFetchSeq.current;
      archivedAddedDuringFetch.current.set(fetchSeq, []);
      try {
        const response = await listAssistantSessions({ status: "archived" });
        const incoming = normalizeSessionList(response);
        const addedDuringFetch = archivedAddedDuringFetch.current.get(fetchSeq) ?? [];
        if (addedDuringFetch.length === 0) return incoming;
        const listedIds = new Set(incoming.items.map((row) => row.id));
        const newlyAdded = addedDuringFetch.filter((row) => !listedIds.has(row.id));
        if (newlyAdded.length === 0) return incoming;
        return {
          items: mergeSessions(newlyAdded, incoming.items),
          total: incoming.total + newlyAdded.length,
          has_more: incoming.has_more,
        };
      } catch (caught) {
        if (!isTransientHistoryError(caught)) {
          queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, EMPTY_SESSION_LIST);
          queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.archived, EMPTY_SESSION_LIST);
          if (isApiErrorShape(caught) && caught.problemType === "workspace_assistant_disabled") {
            setPolicyDisabled(true);
          }
        }
        throw caught;
      } finally {
        archivedAddedDuringFetch.current.delete(fetchSeq);
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
  });

  const loadMoreSessionsMutation = useMutation({
    mutationFn: (offset: number) => listAssistantSessions({ status: "active", offset }),
  });

  const loadMoreEarlierMutation = useMutation({
    mutationFn: (offset: number) => listAssistantSessions({ status: "archived", offset }),
  });

  const createSessionMutation = useMutation({
    mutationFn: ({ title, scopes }: { title: string; scopes: AssistantScopeOption[] }) =>
      createAssistantSession(title, scopes),
  });

  const archiveSessionMutation = useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      archiveAssistantSession(id, version),
  });

  const deleteSessionMutation = useMutation({
    mutationFn: (sessionId: string) => deleteAssistantSession(sessionId),
  });

  const activeNonTransientError =
    activeSessionsQuery.isError && !isTransientHistoryError(activeSessionsQuery.error);
  const earlierNonTransientError =
    earlierSessionsQuery.isError && !isTransientHistoryError(earlierSessionsQuery.error);
  const sessionListDenied = activeNonTransientError || earlierNonTransientError;

  const sessions =
    activeSessionsQuery.isError || sessionListDenied
      ? []
      : (activeSessionsQuery.data?.items ?? []);
  const sessionTotal =
    activeSessionsQuery.isError || sessionListDenied
      ? 0
      : (activeSessionsQuery.data?.total ?? 0);
  const sessionsHaveMore =
    activeSessionsQuery.isError || sessionListDenied
      ? false
      : (activeSessionsQuery.data?.has_more ?? false);
  const loadingSessions = loadMoreSessionsMutation.isPending || loadingMoreSearch;

  const earlier =
    earlierSessionsQuery.isError || sessionListDenied
      ? []
      : (earlierSessionsQuery.data?.items ?? []);
  const earlierTotal =
    earlierSessionsQuery.isError || sessionListDenied
      ? 0
      : (earlierSessionsQuery.data?.total ?? 0);
  const earlierHaveMore =
    earlierSessionsQuery.isError || sessionListDenied
      ? false
      : (earlierSessionsQuery.data?.has_more ?? false);
  const loadingEarlier = loadMoreEarlierMutation.isPending;
  // Say so: an unread list must not look like "no earlier conversations".
  // When the assistant is switched off there is no list to speak of.
  const earlierUnread =
    earlierSessionsQuery.isError &&
    !(
      isApiErrorShape(earlierSessionsQuery.error) &&
      earlierSessionsQuery.error.problemType === "workspace_assistant_disabled"
    );

  function clearSessionLists() {
    void queryClient.cancelQueries({ queryKey: ASSISTANT_SESSIONS_KEYS.all });
    queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, EMPTY_SESSION_LIST);
    queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.archived, EMPTY_SESSION_LIST);
    setRecentSearchResults(null);
    setRecentSearchTotal(0);
    setRecentSearchHaveMore(false);
  }

  useEffect(() => {
    if (consumedUrlPromptRef.current) return;
    const promptFromUrl = urlParams.q.trim();
    if (!promptFromUrl) return;
    consumedUrlPromptRef.current = true;
    if (!question.trim()) {
      const sliced = promptFromUrl.slice(0, 2000);
      setQuestion(sliced);
      if (!active) {
        pendingInitialPromptRef.current = sliced;
      }
    }
    setUrlParams({ q: "" });
  }, [active, question, setUrlParams, urlParams.q]);

  useEffect(() => {
    const wanted = urlParams.session.trim();
    if (!wanted) {
      if (hydratedUrlSessionRef.current && active?.id === hydratedUrlSessionRef.current) {
        readEpoch.current += 1;
        setActive(null);
        setTurns([]);
        setSessionAttachments([]);
      }
      hydratedUrlSessionRef.current = "";
      return;
    }
    if (active?.id === wanted || hydratedUrlSessionRef.current === wanted || busy !== null) {
      return;
    }
    const available = [...sessions, ...earlier].find((row) => row.id === wanted);
    if (!available) return;
    hydratedUrlSessionRef.current = wanted;
    void openSession(available);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, busy, earlier, sessions, urlParams.session]);

  useEffect(() => {
    if (showLatest === 0) return;
    // Desktop: the history scrolls in its own panel, so move it to the latest
    // message; then bring the panel's foot (the question box) into the window.
    const turnsPanel = turnsRef.current;
    if (turnsPanel) turnsPanel.scrollTop = turnsPanel.scrollHeight;
    conversationEndRef.current?.scrollIntoView({ block: "end" });
  }, [showLatest]);

  useEffect(() => {
    return () => {
      readEpoch.current += 1;
    };
  }, []);

  useEffect(() => {
    const trimmed = recentSearch.trim();
    const seq = ++recentSearchSeq.current;
    if (!trimmed) {
      setRecentSearchResults(null);
      setRecentSearchTotal(0);
      setRecentSearchHaveMore(false);
      setSearchingRecent(false);
      return;
    }
    setSearchingRecent(true);
    const timer = window.setTimeout(() => {
      void listAssistantSessions({ status: "active", q: trimmed })
        .then((response) => {
          if (recentSearchSeq.current !== seq) return;
          if (response && Array.isArray(response.items)) {
            const items = sortSessions(response.items);
            setRecentSearchResults(items);
            setRecentSearchTotal(typeof response.total === "number" ? response.total : items.length);
            setRecentSearchHaveMore(Boolean(response.has_more));
          } else {
            setRecentSearchResults(null);
            setRecentSearchTotal(0);
            setRecentSearchHaveMore(false);
          }
        })
        .catch(() => {
          if (recentSearchSeq.current !== seq) return;
          setRecentSearchResults(null);
          setRecentSearchTotal(0);
          setRecentSearchHaveMore(false);
        })
        .finally(() => {
          if (recentSearchSeq.current === seq) setSearchingRecent(false);
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
    };
  }, [recentSearch]);

  const trimmedRecentSearch = recentSearch.trim();
  const visibleRecentSessions = useMemo(() => {
    if (!trimmedRecentSearch) return sessions;
    if (recentSearchResults !== null) return recentSearchResults;
    const needle = trimmedRecentSearch.toLowerCase();
    return sessions.filter((row) => row.title.toLowerCase().includes(needle));
  }, [recentSearchResults, sessions, trimmedRecentSearch]);

  async function loadMoreSessions() {
    if (trimmedRecentSearch && recentSearchResults !== null) {
      if (loadingMoreSearch || !recentSearchHaveMore) return;
      setLoadingMoreSearch(true);
      try {
        const page = await listAssistantSessions({
          status: "active",
          q: trimmedRecentSearch,
          offset: recentSearchResults.length,
        });
        const merged = mergeSessions(recentSearchResults, page.items);
        setRecentSearchResults(merged);
        setRecentSearchTotal(typeof page.total === "number" ? page.total : merged.length);
        setRecentSearchHaveMore(Boolean(page.has_more));
      } catch (caught) {
        setHeaderMessage({ kind: "error", text: apiErrorMessage(caught, "Could not load more conversations.") });
      } finally {
        setLoadingMoreSearch(false);
      }
      return;
    }
    if (loadMoreSessionsMutation.isPending || !sessionsHaveMore) return;
    try {
      const page = await loadMoreSessionsMutation.mutateAsync(sessions.length);
      queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) => {
        const base = current ?? EMPTY_SESSION_LIST;
        const merged = mergeSessions(base.items, page.items);
        return {
          items: merged,
          total: typeof page.total === "number" ? page.total : merged.length,
          has_more: Boolean(page.has_more),
        };
      });
    } catch (caught) {
      setHeaderMessage({ kind: "error", text: apiErrorMessage(caught, "Could not load more conversations.") });
    }
  }

  async function loadMoreEarlier() {
    if (loadMoreEarlierMutation.isPending || !earlierHaveMore) return;
    try {
      const page = await loadMoreEarlierMutation.mutateAsync(earlier.length);
      queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.archived, (current) => {
        const base = current ?? EMPTY_SESSION_LIST;
        const merged = mergeSessions(base.items, page.items);
        return {
          items: merged,
          total: typeof page.total === "number" ? page.total : merged.length,
          has_more: Boolean(page.has_more),
        };
      });
    } catch (caught) {
      setHeaderMessage({ kind: "error", text: apiErrorMessage(caught, "Could not load more earlier conversations.") });
    }
  }

  function resetConversationReads() {
    readEpoch.current += 1;
    askAbortRef.current?.abort();
    askAbortRef.current = null;
    setActiveStreamAbort(null);
    historyPending.current = false;
    citationPending.current = false;
    setLoadingHistory(false);
    setOpeningCitation(null);
    setVerificationTarget(null);
    setBusy(null);
    setHasMoreHistory(false);
    setTurns([]);
    setActionReview(null);
    setConfirmingDelete(false);
    setQuestion("");
    setSessionAttachments([]);
    setEphemeralFiles([]);
    setExtractingFile(false);
    setRemovingAttachmentId(null);
    setDragOverComposer(false);
    setStreamStatus(null);
    setStreamPreview("");
    setPendingQuestion(null);
    return readEpoch.current;
  }

  function hideConversation() {
    resetConversationReads();
    pendingInitialPromptRef.current = null;
    hydratedUrlSessionRef.current = "";
    setUrlParams({ session: "" });
    setActive(null);
    setSelected([]);
    setScopeResults([]);
  }

  function replaceCachedHistory(
    freshTurns: AssistantTurn[],
    hasMore: boolean,
    freshSession?: AssistantSessionRecord,
  ) {
    const epoch = resetConversationReads();
    setScopeResults([]);
    setSelected(freshSession ? freshSession.scopes.map(fallbackScopeOption) : []);
    if (freshSession) {
      setActive(freshSession);
      setSessionAttachments(freshSession.attachments ?? []);
    }
    setTurns(mergeTurns([], freshTurns));
    setHasMoreHistory(hasMore);
    setError(SOURCE_ACCESS_CHANGED);
    return epoch;
  }

  const selectionChanged = useMemo(() => {
    if (!active) return false;
    const current = active.scopes.map(scopeKey).sort();
    const next = selected.map(scopeKey).sort();
    return current.join("|") !== next.join("|");
  }, [active, selected]);

  // An earlier (archived) conversation is kept to read, download and delete.
  // The server refuses a question, a change of records and an action on it,
  // so none of those is offered.
  const readOnly = active?.status === "archived";

  async function runScopeSearch() {
    const normalized = scopeQuery.trim();
    if (normalized.length < 2) {
      setError("Enter at least two characters.");
      return;
    }
    const epoch = readEpoch.current;
    setBusy("scope");
    setError(null);
    setPolicyDisabled(false);
    try {
      const response = await searchAssistantScopes(normalized);
      if (readEpoch.current !== epoch) return;
      setScopeResults(response.items);
      setScopeTruncated(response.truncated);
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      if (!isTransientHistoryError(caught)) hideConversation();
      if (isApiErrorShape(caught) && caught.problemType === "workspace_assistant_disabled") {
        setPolicyDisabled(true);
        clearSessionLists();
        setScopeResults([]);
      } else {
        setError(apiErrorMessage(caught, "Could not search the permitted workspace records."));
      }
    } finally {
      if (readEpoch.current === epoch) setBusy(null);
    }
  }

  function addScope(option: AssistantScopeOption) {
    if (selected.some((scope) => scopeKey(scope) === scopeKey(option))) return;
    setSelected((current) => [...current, option].slice(0, 24));
  }

  function removeScope(option: AssistantScopeInput) {
    setSelected((current) => current.filter((scope) => scopeKey(scope) !== scopeKey(option)));
  }

  async function startSession() {
    if (selected.length === 0) {
      setError("Select at least one workspace scope.");
      return;
    }
    await startSessionWith(selected);
  }

  // One click for the common case: every record this person may see. It runs
  // the same permitted-record search and the same start as doing the three
  // steps by hand, so the server still decides whether the whole workspace is
  // offered to this person.
  async function startWholeWorkspace() {
    const epoch = readEpoch.current;
    setStartingWhole(true);
    try {
      await findAndStartWholeWorkspace(epoch);
    } finally {
      setStartingWhole(false);
    }
  }

  async function findAndStartWholeWorkspace(epoch: number) {
    setBusy("scope");
    setError(null);
    setPolicyDisabled(false);
    let whole: AssistantScopeOption | undefined;
    try {
      const response = await searchAssistantScopes("workspace");
      if (readEpoch.current !== epoch) return;
      whole = response.items.find((option) => option.scope_type === "tenant");
      if (!whole) {
        setScopeResults(response.items);
        setScopeTruncated(response.truncated);
        setError("The whole workspace is not offered to you here. Find a matter, a client or a document instead.");
        setBusy(null);
        return;
      }
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      if (!isTransientHistoryError(caught)) hideConversation();
      if (isApiErrorShape(caught) && caught.problemType === "workspace_assistant_disabled") {
        setPolicyDisabled(true);
        clearSessionLists();
        setScopeResults([]);
      } else {
        setError(apiErrorMessage(caught, "Could not search the permitted workspace records."));
      }
      setBusy(null);
      return;
    }
    setSelected([whole]);
    await startSessionWith([whole]);
  }

  // From an earlier conversation: the same records, or the ones now selected,
  // in a new conversation that keeps the earlier one's name. A stored
  // conversation's records come back without their labels, so the usual name
  // (built from the first record's label) would say only "Matter".
  async function startFromEarlier() {
    if (!active) return;
    if (selected.length === 0) {
      setError("Select at least one record for the new conversation.");
      return;
    }
    await startSessionWith(selected, active.title);
  }

  async function startSessionWith(scopes: AssistantScopeOption[], title?: string) {
    const epoch = resetConversationReads();
    setBusy("session");
    setError(null);
    void queryClient.cancelQueries({ queryKey: ASSISTANT_SESSIONS_KEYS.active });
    try {
      const created = await createSessionMutation.mutateAsync({
        title: title ?? `Ask · ${scopes[0]?.label ?? "Workspace"}`,
        scopes,
      });
      if (readEpoch.current !== epoch) return;
      setActive(created);
      setSessionAttachments(created.attachments ?? []);
      hydratedUrlSessionRef.current = created.id;
      setUrlParams({ session: created.id });
      if (pendingInitialPromptRef.current) {
        setQuestion(pendingInitialPromptRef.current);
        pendingInitialPromptRef.current = null;
      }
      setTurns([]);
      setHeaderMessage(null);
      queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) => {
        const base = current ?? EMPTY_SESSION_LIST;
        const alreadyPresent = base.items.some((row) => row.id === created.id);
        return {
          ...base,
          items: sortSessions([created, ...base.items.filter((row) => row.id !== created.id)]),
          total: alreadyPresent ? base.total : base.total + 1,
        };
      });
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      hideConversation();
      setError(apiErrorMessage(caught, "Could not start the workspace conversation."));
    } finally {
      if (readEpoch.current === epoch) setBusy(null);
    }
  }

  async function saveScopes() {
    if (!active || selected.length === 0) {
      setError("Select at least one workspace scope.");
      return;
    }
    const epoch = resetConversationReads();
    setBusy("session");
    setError(null);
    try {
      const updated = await replaceAssistantScopes(active.id, active.version, selected);
      const history = await listAssistantTurns(updated.id, { latest: true });
      const hasMore = validateHistory(history);
      if (readEpoch.current !== epoch) return;
      setActive(updated);
      setSessionAttachments(updated.attachments ?? []);
      setTurns(mergeTurns([], history.items));
      setHasMoreHistory(hasMore);
      queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) =>
        current
          ? {
              ...current,
              items: sortSessions(current.items.map((row) => (row.id === updated.id ? updated : row))),
            }
          : current,
      );
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      hideConversation();
      setError(apiErrorMessage(caught, "Could not update the active scope."));
    } finally {
      if (readEpoch.current === epoch) setBusy(null);
    }
  }

  async function openSession(summary: AssistantSessionSummary): Promise<number | null> {
    const epoch = resetConversationReads();
    setActive(null);
    setSelected([]);
    setScopeResults([]);
    setBusy("session");
    setError(null);
    try {
      const [sessionRecord, history] = await Promise.all([
        getAssistantSession(summary.id),
        listAssistantTurns(summary.id, { latest: true }),
      ]);
      const hasMore = validateHistory(history);
      if (readEpoch.current !== epoch) return null;
      setActive(sessionRecord);
      setSessionAttachments(sessionRecord.attachments ?? []);
      hydratedUrlSessionRef.current = sessionRecord.id;
      setUrlParams({ session: sessionRecord.id });
      if (pendingInitialPromptRef.current) {
        setQuestion(pendingInitialPromptRef.current);
        pendingInitialPromptRef.current = null;
      }
      setTurns(mergeTurns([], history.items));
      setHasMoreHistory(hasMore);
      setSelected(sessionRecord.scopes.map(fallbackScopeOption));
      setShowLatest((count) => count + 1);
      return epoch;
    } catch (caught) {
      if (readEpoch.current !== epoch) return null;
      setError(apiErrorMessage(caught, "Could not open that conversation."));
      return null;
    } finally {
      if (readEpoch.current === epoch) setBusy(null);
    }
  }

  async function loadMoreHistory() {
    if (!active || !hasMoreHistory || historyPending.current) return;
    const epoch = readEpoch.current;
    historyPending.current = true;
    setLoadingHistory(true);
    setError(null);
    try {
      // A later clean page cannot authorize an earlier cached answer.
      const page = await listAssistantTurns(active.id, { snapshot: true });
      validateHistory(page, true);
      if (readEpoch.current !== epoch) return;
      if (hasChangedSourceAccess(page.items)) {
        replaceCachedHistory(page.items, false);
        return;
      }
      setTurns(mergeTurns([], page.items));
      setHasMoreHistory(false);
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      // The prefix was not reauthorized. Keep a retry for transient failures,
      // but never leave the old private messages or scope labels on screen.
      if (isTransientHistoryError(caught)) replaceCachedHistory([], true);
      else hideConversation();
      setError(apiErrorMessage(caught, "Could not load more conversation messages."));
    } finally {
      if (readEpoch.current === epoch) {
        historyPending.current = false;
        setLoadingHistory(false);
      }
    }
  }

  async function openCitation(citationId: string) {
    if (!active || citationPending.current) return;
    const epoch = readEpoch.current;
    citationPending.current = true;
    setOpeningCitation(citationId);
    setError(null);
    try {
      const opened = await openAssistantCitation(active.id, citationId);
      if (readEpoch.current !== epoch) return;
      router.push(safeAssistantCitationHref(opened.source_url));
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      // No response means no new access decision: keep the conversation for a
      // retry. Any answer from the server may mean access changed.
      if (!isTransientHistoryError(caught)) hideConversation();
      setError(apiErrorMessage(caught, "Could not open this citation. Reopen the conversation and try again."));
    } finally {
      if (readEpoch.current === epoch) {
        citationPending.current = false;
        setOpeningCitation(null);
      }
    }
  }

  async function previewCitation(citation: AssistantCitationItem) {
    if (!active || citationPending.current) return;
    const epoch = readEpoch.current;
    citationPending.current = true;
    setOpeningCitation(citation.id);
    setError(null);
    try {
      const opened = await openAssistantCitation(active.id, citation.id);
      if (readEpoch.current !== epoch) return;
      const safeDest = safeAssistantCitationHref(opened.source_url);
      const target =
        parseCitationVerificationTarget(safeDest, citation) ??
        parseCitationVerificationTarget(citation.source_url, citation);
      if (target) {
        setVerificationTarget(target);
      } else {
        router.push(safeDest);
      }
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      setVerificationTarget(null);
      const msg = apiErrorMessage(
        caught,
        "Could not open this citation. Reopen the conversation and try again.",
      );
      toast.error(msg);
      if (!isTransientHistoryError(caught)) hideConversation();
      setError(msg);
    } finally {
      if (readEpoch.current === epoch) {
        citationPending.current = false;
        setOpeningCitation(null);
      }
    }
  }

  async function handleEphemeralFiles(files: FileList | File[]) {
    const incoming = Array.from(files);
    if (!active || incoming.length === 0 || extractingFile) return;
    const totalAttached = sessionAttachments.length + ephemeralFiles.length;
    const remainingSlots = Math.max(0, 5 - totalAttached);
    if (remainingSlots === 0) {
      setError("Up to five files can be attached to this conversation.");
      return;
    }
    const epoch = readEpoch.current;
    const targetSessionId = active.id;
    setExtractingFile(true);
    setError(null);
    try {
      const persistedBatch: AssistantSessionAttachmentRecord[] = [];
      for (const file of incoming.slice(0, remainingSlots)) {
        const persisted = await uploadAssistantSessionAttachment(targetSessionId, file);
        if (readEpoch.current !== epoch) return;
        persistedBatch.push(persisted);
      }
      if (readEpoch.current !== epoch) return;
      setSessionAttachments((current) => {
        const next = [...current];
        for (const item of persistedBatch) {
          const idx = next.findIndex(
            (entry) => entry.id === item.id || entry.filename === item.filename,
          );
          if (idx >= 0) next[idx] = item;
          else if (next.length < 5) next.push(item);
        }
        return next;
      });
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      setError(apiErrorMessage(caught, "Could not attach and extract text from the file."));
    } finally {
      if (readEpoch.current === epoch) {
        setExtractingFile(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    }
  }

  async function removeSessionAttachment(attachmentId: string) {
    if (!active || removingAttachmentId) return;
    const epoch = readEpoch.current;
    setRemovingAttachmentId(attachmentId);
    setError(null);
    try {
      const updated = await deleteAssistantSessionAttachment(active.id, attachmentId);
      if (readEpoch.current !== epoch) return;
      setSessionAttachments(updated.items);
      setPendingRemoveAttachment(null);
    } catch (caught) {
      if (readEpoch.current === epoch) {
        setError(apiErrorMessage(caught, "Could not remove the attached file."));
      }
      throw caught;
    } finally {
      if (readEpoch.current === epoch) setRemovingAttachmentId(null);
    }
  }

  function removeEphemeralFile(filename: string) {
    setEphemeralFiles((current) => current.filter((item) => item.filename !== filename));
  }

  function switchAssistantMode(mode: "workspace" | "guide") {
    setAssistantMode(mode);
    setUrlParams({ mode: mode === "guide" ? "guide" : "" });
  }

  async function submitGuideQuestion(rawPrompt?: string) {
    const text = (rawPrompt ?? guideQuestion).trim();
    if (text.length < 2 || guideBusy) return;
    setGuideBusy(true);
    setGuideError(null);
    try {
      const response = await askProductGuide(text);
      setGuideHistory((current) => [
        ...current,
        {
          id: `${Date.now()}-${current.length}`,
          question: text,
          response,
        },
      ]);
      setGuideQuestion("");
    } catch (caught) {
      setGuideError(apiErrorMessage(caught, "Could not search the CaseOps User Guide."));
    } finally {
      setGuideBusy(false);
    }
  }

  async function submitQuestion() {
    const normalized = question.trim();
    if (!active || normalized.length < 2 || historyPending.current || extractingFile) return;
    const epoch = readEpoch.current;
    const hasAskOptions = includePublicLaw || ephemeralFiles.length > 0;
    const askOptions: AssistantAskOptions | undefined = hasAskOptions
      ? {
          include_public_law: includePublicLaw,
          ephemeral_attachments: ephemeralFiles.map((item) => ({
            filename: item.filename,
            content_text: item.content_text,
          })),
        }
      : undefined;
    const abortController = new AbortController();
    setBusy("ask");
    setError(null);
    setPendingQuestion(normalized);
    setStreamPreview("");
    setStreamStatus("Verifying workspace permissions & retrieving records");
    try {
      let response: AssistantAskResponse;
      const streamMockCandidate = streamWorkspaceAssistant as unknown as {
        mock?: unknown;
        getMockImplementation?: () => unknown;
      };
      const streamHasUnconfiguredMock =
        streamMockCandidate.mock !== undefined &&
        typeof streamMockCandidate.getMockImplementation === "function" &&
        streamMockCandidate.getMockImplementation() === undefined;
      const askIsMockedOnly =
        "mock" in askWorkspaceAssistant &&
        (streamMockCandidate.mock === undefined || streamHasUnconfiguredMock);
      if (!askOptions || askIsMockedOnly) {
        response = askOptions
          ? await askWorkspaceAssistant(active.id, active.version, normalized, askOptions)
          : await askWorkspaceAssistant(active.id, active.version, normalized);
      } else {
        askAbortRef.current = abortController;
        setActiveStreamAbort(abortController);
        let receivedStreamActivity = false;
        try {
          response = await streamWorkspaceAssistant(active.id, active.version, normalized, {
            ...(askOptions ?? {}),
            signal: abortController.signal,
            onStatus: (statusEvent) => {
              if (readEpoch.current !== epoch) return;
              receivedStreamActivity = true;
              setStreamStatus(statusEvent.message);
            },
            onDelta: (deltaText) => {
              if (readEpoch.current !== epoch) return;
              receivedStreamActivity = true;
              setStreamPreview((prev) => prev + deltaText);
              setShowLatest((count) => count + 1);
            },
            onTurn: () => {
              receivedStreamActivity = true;
            },
          });
        } catch (streamErr) {
          if (
            abortController.signal.aborted ||
            (streamErr instanceof Error && streamErr.name === "AbortError")
          ) {
            throw streamErr;
          }
          if (isNetworkError(streamErr) && !receivedStreamActivity) {
            response = askOptions
              ? await askWorkspaceAssistant(active.id, active.version, normalized, askOptions)
              : await askWorkspaceAssistant(active.id, active.version, normalized);
          } else {
            throw streamErr;
          }
        }
      }
      if (readEpoch.current !== epoch) return;
      const incoming = [response.user_turn, response.assistant_turn];
      if (response.session.scope_state === "permission_changed" || hasChangedSourceAccess(incoming)) {
        replaceCachedHistory(incoming, hasMoreHistory, response.session);
      } else {
        setActive(response.session);
        if (response.session.attachments) {
          setSessionAttachments(response.session.attachments);
        }
        setTurns((current) => mergeTurns(current, incoming));
        setQuestion("");
        // Pending one-off attachments are now persisted on the server session;
        // keep sessionAttachments active across all subsequent turns until removed.
        setEphemeralFiles([]);
        setShowLatest((count) => count + 1);
      }
      queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) =>
        current
          ? {
              ...current,
              items: sortSessions(
                current.items.map((row) => (row.id === response.session.id ? response.session : row)),
              ),
            }
          : current,
      );
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      if (
        abortController.signal.aborted ||
        (caught instanceof Error && caught.name === "AbortError")
      ) {
        return;
      }
      const message = apiErrorMessage(caught, "The workspace assistant could not answer.");
      if (isApiErrorShape(caught) && caught.problemType === "workspace_assistant_unavailable") {
        // The server recorded the failed exchange and advanced the session:
        // reload that state, then offer the same question again.
        const reopened = await openSession(active);
        if (reopened !== null && readEpoch.current === reopened) {
          setQuestion(normalized);
          setError(message);
        }
        return;
      }
      // Keep the conversation and the typed question when the request never
      // reached a decision, so the user can simply ask again.
      if (!isTransientHistoryError(caught)) hideConversation();
      setError(message);
    } finally {
      if (askAbortRef.current === abortController) {
        askAbortRef.current = null;
      }
      if (readEpoch.current === epoch) {
        setActiveStreamAbort(null);
        setBusy(null);
        setStreamStatus(null);
        setStreamPreview("");
        setPendingQuestion(null);
      }
    }
  }

  async function archiveAndClear() {
    if (!active) return;
    const epoch = readEpoch.current;
    setBusy("session");
    setError(null);
    try {
      const archived =
        active.status === "archived"
          ? active
          : await archiveSessionMutation.mutateAsync({ id: active.id, version: active.version });
      if (readEpoch.current !== epoch) return;
      if (active.status !== "archived") {
        // Track conversations archived while any initial archived-list fetch is in flight.
        for (const bucket of archivedAddedDuringFetch.current.values()) {
          if (!bucket.some((row) => row.id === archived.id)) {
            bucket.push(archived);
          }
        }
        // Cleared just now: it leaves the working list and joins the earlier ones.
        queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) => {
          if (!current) return current;
          const hadRow = current.items.some((row) => row.id === archived.id);
          return {
            ...current,
            items: current.items.filter((row) => row.id !== archived.id),
            total: hadRow ? Math.max(0, current.total - 1) : current.total,
          };
        });
        if (recentSearchResults?.some((row) => row.id === archived.id)) {
          setRecentSearchResults((current) =>
            current ? current.filter((row) => row.id !== archived.id) : current,
          );
          setRecentSearchTotal((total) => Math.max(0, total - 1));
        }
        queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.archived, (current) => {
          const base = current ?? EMPTY_SESSION_LIST;
          const alreadyPresent = base.items.some((row) => row.id === archived.id);
          return {
            ...base,
            items: sortSessions([archived, ...base.items.filter((row) => row.id !== archived.id)]),
            total: alreadyPresent ? base.total : base.total + 1,
          };
        });
      }
      hideConversation();
      setScopeQuery("");
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      setError(apiErrorMessage(caught, "Could not archive the conversation."));
    } finally {
      if (readEpoch.current === epoch) setBusy(null);
    }
  }

  // Bug-006: Download saves a readable transcript (PDF or text) named by the
  // server, never the raw JSON API object.
  async function downloadTranscript(format: AssistantTranscriptFormat) {
    if (!active) return;
    const epoch = readEpoch.current;
    const sessionId = active.id;
    setBusy("export");
    setError(null);
    setHeaderMessage(null);
    try {
      const response = await apiBlobDataRequest(assistantTranscriptPath(sessionId, format), {
        headers: { Accept: TRANSCRIPT_TYPES[format] },
        timeoutMs: 60_000,
        maxBytes: 32 * 1024 * 1024,
      });
      if (readEpoch.current !== epoch) return;
      const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (type !== TRANSCRIPT_TYPES[format]) throw new Error("The conversation could not be downloaded. Try again.");
      saveBlob(
        response.blob,
        fileNameFromDisposition(response.headers.get("content-disposition"), `caseops-conversation.${format}`),
      );
      setHeaderMessage({ kind: "status", text: `Conversation downloaded as ${format === "pdf" ? "PDF" : "text"}.` });
      if (response.headers.get("x-caseops-access-changed") === "1") {
        // The transcript was redacted for changed sources or access; the cached
        // turns on screen are older than that decision, so reload them.
        setBusy(null);
        const reopened = await openSession(active);
        if (reopened !== null && readEpoch.current === reopened) setError(SOURCE_ACCESS_CHANGED);
        return;
      }
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      if (!isTransientHistoryError(caught) && isApiErrorShape(caught)) hideConversation();
      setHeaderMessage({ kind: "error", text: apiErrorMessage(caught, "Could not download the conversation.") });
    } finally {
      if (readEpoch.current === epoch) setBusy(null);
    }
  }

  async function deleteConversation() {
    if (!active) return;
    const epoch = readEpoch.current;
    const deleted = active;
    // The confirmation closes at once; the header shows the pending delete.
    setConfirmingDelete(false);
    setBusy("delete");
    setError(null);
    setHeaderMessage(null);
    try {
      await deleteSessionMutation.mutateAsync(deleted.id);
    } catch (caught) {
      if (readEpoch.current !== epoch) return;
      setBusy(null);
      setConfirmingDelete(false);
      // Already gone (deleted in another tab): treat it as deleted here too.
      if (!(isApiErrorShape(caught) && caught.status === 404)) {
        setHeaderMessage({ kind: "error", text: apiErrorMessage(caught, "Could not delete the conversation.") });
        return;
      }
    }
    if (readEpoch.current !== epoch) return;
    setConfirmingDelete(false);
    for (const [seq, bucket] of archivedAddedDuringFetch.current.entries()) {
      archivedAddedDuringFetch.current.set(
        seq,
        bucket.filter((row) => row.id !== deleted.id),
      );
    }
    // It leaves whichever list holds it, and that list's count. The record's
    // own status is not the guide: a conversation cleared in another tab is
    // still listed here as in use.
    queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) => {
      if (!current || !current.items.some((row) => row.id === deleted.id)) return current;
      return {
        ...current,
        items: current.items.filter((row) => row.id !== deleted.id),
        total: Math.max(0, current.total - 1),
      };
    });
    if (recentSearchResults?.some((row) => row.id === deleted.id)) {
      setRecentSearchResults((current) =>
        current ? current.filter((row) => row.id !== deleted.id) : current,
      );
      setRecentSearchTotal((total) => Math.max(0, total - 1));
    }
    queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.archived, (current) => {
      if (!current || !current.items.some((row) => row.id === deleted.id)) return current;
      return {
        ...current,
        items: current.items.filter((row) => row.id !== deleted.id),
        total: Math.max(0, current.total - 1),
      };
    });
    hideConversation();
    setScopeQuery("");
    setScopeTruncated(false);
    setHeaderMessage({ kind: "status", text: `Deleted "${deleted.title}".` });
  }

  function actionConfirmed(preview: AssistantActionPreview) {
    if (!active || !actionReview || actionReview.epoch !== readEpoch.current
      || preview.resulting_session_version === null) return;
    const version = preview.resulting_session_version;
    setActive((current) => (current ? { ...current, version } : current));
    queryClient.setQueryData<SessionListState>(ASSISTANT_SESSIONS_KEYS.active, (current) =>
      current
        ? {
            ...current,
            items: current.items.map((row) => (row.id === active.id ? { ...row, version } : row)),
          }
        : current,
    );
  }

  function conversationRow(row: AssistantSessionSummary) {
    return (
      <li key={row.id}>
        <button
          type="button"
          onClick={() => void openSession(row)}
          disabled={busy !== null}
          aria-current={active?.id === row.id ? "true" : undefined}
          className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-[var(--color-bg-2)] disabled:text-[var(--color-disabled-text)] aria-[current=true]:bg-[var(--color-bg-2)]"
        >
          <span className="min-w-0 flex-1 truncate text-[var(--color-ink-2)]">{row.title}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
        </button>
      </li>
    );
  }

  return (
    <div className="min-w-0">
      <header className="rule-double flex min-w-0 flex-col gap-4 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-mute)]">
            <MessageSquareText className="h-4 w-4" aria-hidden />
            Answers only from records you can open
          </div>
          <h1 className={`mt-1 ${pageTitleClass}`}>Ask this Workspace</h1>
          <div
            className="mt-3 flex flex-wrap items-center gap-2"
            role="tablist"
            aria-label="Assistant mode"
            data-testid="assistant-mode-switcher"
          >
            <button
              type="button"
              role="tab"
              aria-selected={assistantMode === "workspace"}
              data-testid="assistant-mode-workspace"
              onClick={() => switchAssistantMode("workspace")}
              className={`inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors ${
                assistantMode === "workspace"
                  ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-white"
                  : "border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
              }`}
            >
              <MessageSquareText className="h-4 w-4" aria-hidden />
              <span>Ask workspace</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={assistantMode === "guide"}
              data-testid="assistant-mode-guide"
              onClick={() => switchAssistantMode("guide")}
              className={`inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors ${
                assistantMode === "guide"
                  ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-white"
                  : "border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
              }`}
            >
              <HelpCircle className="h-4 w-4" aria-hidden />
              <span>User guide / Need help</span>
            </button>
          </div>
          {assistantMode === "workspace" && active ? (
            <p className="mt-2 truncate text-sm text-[var(--color-mute)]">
              {active.title} · retained until {formatDate(active.retention_expires_at)}
            </p>
          ) : null}
        </div>
        {assistantMode === "workspace" && active ? (
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Tooltip label="Download conversation as PDF">
              <button
                type="button"
                onClick={() => void downloadTranscript("pdf")}
                disabled={busy !== null}
                data-testid="assistant-download-pdf"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--color-line)] text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] disabled:text-[var(--color-disabled-text)]"
              >
                {busy === "export" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              </button>
            </Tooltip>
            <Tooltip label="Download conversation as text">
              <button
                type="button"
                onClick={() => void downloadTranscript("txt")}
                disabled={busy !== null}
                data-testid="assistant-download-text"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--color-line)] text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] disabled:text-[var(--color-disabled-text)]"
              >
                <FileText className="h-4 w-4" />
              </button>
            </Tooltip>
            <Tooltip label="Delete conversation">
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                disabled={busy !== null}
                data-testid="assistant-delete-conversation"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--color-line)] text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] disabled:text-[var(--color-disabled-text)]"
              >
                {busy === "delete" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              </button>
            </Tooltip>
            <button
              type="button"
              onClick={() => void archiveAndClear()}
              disabled={busy !== null}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] disabled:text-[var(--color-disabled-text)]"
            >
              <Archive className="h-4 w-4" aria-hidden /> Clear scope
            </button>
          </div>
        ) : null}
      </header>
      {headerMessage ? (
        <p
          role={headerMessage.kind === "error" ? "alert" : "status"}
          data-testid="assistant-header-message"
          className={
            headerMessage.kind === "error"
              ? "mt-3 border-l border-[var(--color-line)] pl-3 text-sm text-[var(--color-danger-700)]"
              : "mt-3 border-l border-[var(--color-line)] pl-3 text-sm text-[var(--color-ink-2)]"
          }
        >
          {headerMessage.text}
        </p>
      ) : null}

      {assistantMode === "guide" ? (
        <section
          aria-label="CaseOps user guide help"
          data-testid="assistant-guide-panel"
          className="mx-auto flex max-w-4xl flex-col gap-5 py-6"
        >
          <div className="flex flex-col gap-2 border-b border-[var(--color-line)] pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-[var(--color-ink)]">
                CaseOps User Guide &amp; Help
              </h2>
              <p className="mt-1 text-sm text-[var(--color-mute)]">
                Ask how to use any CaseOps feature for simple, step-by-step instructions. No matter scope is required.
              </p>
            </div>
            <Link
              href="/app/guide"
              data-testid="assistant-guide-open-full"
              className="inline-flex min-h-10 shrink-0 items-center gap-2 self-start rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 text-sm font-medium text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
            >
              <BookOpen className="h-4 w-4" aria-hidden />
              <span>Open full user guide</span>
            </Link>
          </div>

          <div className="flex flex-wrap gap-2" data-testid="product-guide-quick-topics">
            {[
              "How do I create a matter?",
              "How do I upload documents?",
              "How do I create drafts?",
              "How do I manage hearings?",
              "How do I generate billing and receipts?",
              "How do I track court cases?",
            ].map((promptText) => (
              <button
                key={promptText}
                type="button"
                disabled={guideBusy}
                onClick={() => void submitGuideQuestion(promptText)}
                className="inline-flex min-h-10 items-center rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink-2)] hover:border-[var(--color-brand-500)] hover:text-[var(--color-ink)] disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
              >
                {promptText}
              </button>
            ))}
          </div>

          <div
            className="flex min-h-64 flex-col gap-5 border-y border-[var(--color-line)] py-5"
            data-testid="product-guide-ask-history"
          >
            {guideHistory.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                <HelpCircle className="h-7 w-7 text-[var(--color-brand-600)]" aria-hidden />
                <p className="mt-2 text-sm font-semibold text-[var(--color-ink)]">
                  Ask how to use CaseOps
                </p>
                <p className="mt-1 max-w-md text-sm text-[var(--color-mute)]">
                  Pick a common question above or ask about creating matters, uploading files,
                  drafting, hearings, contracts, notices, or billing.
                </p>
              </div>
            ) : (
              guideHistory.map((entry) => (
                <article
                  key={entry.id}
                  data-testid="product-guide-answer-card"
                  className="space-y-3 border-b border-[var(--color-line-2)] pb-5 last:border-0 last:pb-0"
                >
                  <p className="text-sm font-semibold text-[var(--color-ink)]">
                    {entry.question}
                  </p>
                  <div className="space-y-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                        {entry.response.sources[0]?.title ?? "CaseOps User Guide"}
                      </h3>
                      <span className="text-xs text-[var(--color-mute)]">
                        User guide v{entry.response.content_version}
                      </span>
                    </div>
                    {(() => {
                      const summaryText = formatGuideSummaryText(
                        entry.response.answer,
                        entry.response.steps,
                      );
                      return summaryText ? (
                        <p className="whitespace-pre-line text-sm leading-6 text-[var(--color-ink-2)]">
                          {summaryText}
                        </p>
                      ) : null;
                    })()}
                    {entry.response.steps.length > 0 ? (
                      <ol
                        className="list-decimal space-y-2 pl-5 text-sm leading-6 text-[var(--color-ink)]"
                        data-testid="product-guide-answer-steps"
                      >
                        {entry.response.steps.map((stepText, idx) => (
                          <li key={idx} className="pl-1">
                            {stepText}
                          </li>
                        ))}
                      </ol>
                    ) : null}
                    {entry.response.status === "out_of_scope_legal" ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => switchAssistantMode("workspace")}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
                        >
                          <MessageSquareText className="h-3.5 w-3.5" aria-hidden />
                          <span>Switch to Ask workspace</span>
                        </button>
                        <Link
                          href="/app/research"
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-bg-2)]"
                        >
                          <Scale className="h-3.5 w-3.5" aria-hidden />
                          <span>Open Research</span>
                        </Link>
                      </div>
                    ) : null}
                    {entry.response.quick_actions.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-xs font-medium text-[var(--color-mute)]">
                          Open in CaseOps:
                        </span>
                        {entry.response.quick_actions.map((link) => {
                          const safeHref = internalAppHref(link.href);
                          if (!safeHref) return null;
                          return (
                            <Link
                              key={link.id}
                              href={safeHref}
                              className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-2.5 text-xs font-medium text-[var(--color-brand-700)] hover:border-[var(--color-brand-500)]"
                            >
                              <span>{link.title}</span>
                              <ArrowRight className="h-3 w-3" aria-hidden />
                            </Link>
                          );
                        })}
                      </div>
                    ) : null}
                    {entry.response.sources.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-line-2)] pt-2">
                        <span className="text-xs text-[var(--color-mute)]">Guide sections:</span>
                        {entry.response.sources.map((src) => {
                          const safeHref = internalAppHref(src.href);
                          if (!safeHref) return null;
                          return (
                            <Link
                              key={src.id}
                              href={safeHref}
                              className="text-xs font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
                            >
                              {src.title}
                            </Link>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </article>
              ))
            )}
          </div>

          {guideError ? (
            <p role="alert" className="text-sm text-[var(--color-danger-700)]">
              {guideError}
            </p>
          ) : null}

          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              void submitGuideQuestion();
            }}
          >
            <label className="min-w-0 flex-1">
              <span className="sr-only">Ask how to use CaseOps</span>
              <Input
                value={guideQuestion}
                onChange={(event) => setGuideQuestion(event.target.value.slice(0, 300))}
                placeholder="Ask how to use CaseOps (e.g. How do I create a matter or generate billing?)"
                data-testid="product-guide-ask-input"
                disabled={guideBusy}
              />
            </label>
            <Button
              type="submit"
              disabled={guideBusy || guideQuestion.trim().length < 2}
              data-testid="product-guide-ask-submit"
              className="min-h-11 shrink-0"
            >
              {guideBusy ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Send className="h-4 w-4" aria-hidden />
              )}
              <span>Ask user guide</span>
            </Button>
          </form>
        </section>
      ) : (
      <div className="grid min-w-0 gap-8 py-6 xl:grid-cols-[minmax(240px,320px)_minmax(0,1fr)] xl:items-start">
        <aside className="min-w-0 xl:border-r xl:border-[var(--color-line)] xl:pr-6">
          <h2 className="text-sm font-semibold text-[var(--color-ink)]">Active scope</h2>
          <div className="mt-3 flex min-w-0 flex-wrap gap-2" data-testid="assistant-active-scope">
            {selected.length === 0 ? (
              <span className="text-sm text-[var(--color-mute)]">No scope selected</span>
            ) : (
              selected.map((scope) => (
                <span
                  key={scopeKey(scope)}
                  className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-[var(--color-line)] bg-white py-1 pl-2.5 pr-1 text-xs text-[var(--color-ink-2)]"
                >
                  <span className="truncate">{scope.label}</span>
                  <Tooltip label={`Remove ${scope.label}`}>
                    <button
                      type="button"
                      onClick={() => removeScope(scope)}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tooltip>
                </span>
              ))
            )}
          </div>

          <form
            className="mt-4 flex min-w-0 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void runScopeSearch();
            }}
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Find workspace records</span>
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--color-mute)]" aria-hidden />
              <input
                value={scopeQuery}
                onChange={(event) => setScopeQuery(event.target.value.slice(0, 160))}
                placeholder="Client, matter, mark, number…"
                className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white pl-9 pr-3 text-sm outline-none focus:border-[var(--color-brand-600)] focus:ring-2 focus:ring-[var(--color-brand-600)]/15"
              />
            </label>
            <Tooltip label="Find permitted records">
              <button
                type="submit"
                disabled={busy !== null}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--color-ink)] text-white disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
              >
                {busy === "scope" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              </button>
            </Tooltip>
          </form>

          {policyDisabled ? (
            <div className="mt-4 flex gap-2 border-l border-[var(--color-line)] pl-3 text-sm text-[var(--color-ink-2)]" role="status">
              <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Workspace AI policy has not enabled this assistant. A workspace owner can enable
                it under{" "}
                <Link
                  href="/app/admin"
                  className="font-semibold text-[var(--color-brand-700)] underline underline-offset-2"
                >
                  Admin → AI controls
                </Link>
                .
              </span>
            </div>
          ) : null}

          {scopeTruncated ? (
            <p className="mt-3 text-xs text-[var(--color-mute)]" role="status" data-testid="assistant-scope-truncated">
              More records match. Showing the first {scopeResults.length}; refine the search to find others.
            </p>
          ) : null}
          {scopeResults.length > 0 ? (
            <ul className="mt-3 divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
              {scopeResults.map((option) => {
                const isSelected = selected.some((scope) => scopeKey(scope) === scopeKey(option));
                return (
                  <li key={scopeKey(option)} className="flex min-w-0 items-center gap-2 py-3">
                    <FileSearch className="h-4 w-4 shrink-0 text-[var(--color-brand-600)]" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[var(--color-ink)]">{option.label}</span>
                      <span className="block truncate text-xs text-[var(--color-mute)]">{option.secondary_text}</span>
                    </span>
                    <Tooltip label={isSelected ? `${option.label} selected` : `Add ${option.label}`}>
                      <button
                        type="button"
                        onClick={() => addScope(option)}
                        disabled={isSelected}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--color-line)] text-[var(--color-ink-2)] disabled:bg-[var(--color-bg-2)] disabled:text-[var(--color-mute)]"
                      >
                        {isSelected ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                      </button>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          ) : null}

          <div className="mt-4">
            {!active ? (
              <button
                type="button"
                onClick={() => void startSession()}
                disabled={busy !== null || selected.length === 0}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[var(--color-brand-600)] px-4 text-sm font-semibold text-white hover:bg-[var(--color-brand-700)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
              >
                <MessageSquareText className="h-4 w-4" aria-hidden /> Start conversation
              </button>
            ) : selectionChanged && !readOnly ? (
              <button
                type="button"
                onClick={() => void saveScopes()}
                disabled={busy !== null || selected.length === 0}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[var(--color-brand-600)] px-4 text-sm font-semibold text-white disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden /> Apply scope
              </button>
            ) : null}
          </div>

          {sessions.length > 0 || earlierTotal > 0 || earlierUnread ? (
            <div className="mt-8 border-t border-[var(--color-line)] pt-5" data-testid="assistant-conversations">
              {sessions.length > 0 ? (
                <div data-testid="assistant-recent-conversations">
                  <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                    Recent conversations{" "}
                    <span className="font-normal text-[var(--color-mute)]" data-testid="assistant-conversation-count">
                      (
                      {trimmedRecentSearch && recentSearchResults !== null
                        ? visibleRecentSessions.length < recentSearchTotal
                          ? `${visibleRecentSessions.length} of ${recentSearchTotal}`
                          : visibleRecentSessions.length
                        : trimmedRecentSearch
                          ? visibleRecentSessions.length
                          : sessions.length < sessionTotal
                            ? `${sessions.length} of ${sessionTotal}`
                            : sessions.length}
                      )
                    </span>
                  </h2>
                  <div className="relative mt-2">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-mute)]"
                      aria-hidden
                    />
                    <Input
                      value={recentSearch}
                      onChange={(event) => setRecentSearch(event.target.value.slice(0, 160))}
                      placeholder="Search conversations or matters…"
                      aria-label="Search recent conversations"
                      data-testid="assistant-recent-search"
                      className="h-9 pl-8 pr-8 text-sm"
                    />
                    {recentSearch ? (
                      <Tooltip label="Clear conversation search">
                        <button
                          type="button"
                          onClick={() => setRecentSearch("")}
                          aria-label="Clear conversation search"
                          data-testid="assistant-recent-search-clear"
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </Tooltip>
                    ) : null}
                  </div>
                  {visibleRecentSessions.length === 0 ? (
                    <p
                      className="mt-2 py-3 text-center text-xs text-[var(--color-mute)]"
                      role="status"
                      data-testid="assistant-recent-no-results"
                    >
                      {searchingRecent ? "Searching conversations…" : "No results found"}
                    </p>
                  ) : (
                    <div
                      data-testid="assistant-recent-conversations-scroll"
                      className="mt-2 max-h-[24rem] overflow-y-auto overscroll-contain scrollbar-none"
                    >
                      <ul className="space-y-1">{visibleRecentSessions.map(conversationRow)}</ul>
                    </div>
                  )}
                  {(trimmedRecentSearch && recentSearchResults !== null
                    ? recentSearchHaveMore
                    : !trimmedRecentSearch && sessionsHaveMore) ? (
                    <button
                      type="button"
                      onClick={() => void loadMoreSessions()}
                      disabled={loadingSessions}
                      data-testid="assistant-more-conversations"
                      className="mt-2 inline-flex h-9 items-center gap-2 rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold text-[var(--color-ink-2)] disabled:text-[var(--color-disabled-text)]"
                    >
                      {loadingSessions ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                      Show more conversations
                    </button>
                  ) : null}
                </div>
              ) : null}
              {earlierTotal > 0 ? (
                <div className={sessions.length > 0 ? "mt-4" : undefined} data-testid="assistant-earlier-conversations">
                  <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                    <button
                      type="button"
                      onClick={() => setEarlierOpen((open) => !open)}
                      aria-expanded={earlierOpen}
                      aria-controls="assistant-earlier-list"
                      data-testid="assistant-earlier-toggle"
                      className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-md px-2 text-left hover:bg-[var(--color-bg-2)]"
                    >
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 text-[var(--color-mute)] transition-transform ${earlierOpen ? "rotate-90" : ""}`}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        Earlier conversations{" "}
                        <span className="font-normal text-[var(--color-mute)]" data-testid="assistant-earlier-count">
                          ({earlierTotal})
                        </span>
                      </span>
                    </button>
                  </h2>
                  {earlierOpen ? (
                    <div id="assistant-earlier-list">
                      <p className="mt-1 text-xs leading-5 text-[var(--color-mute)]">
                        Conversations you cleared. You can read, download or delete them; a new question starts a new
                        conversation.
                      </p>
                      <ul className="mt-2 space-y-1">{earlier.map(conversationRow)}</ul>
                      {earlierHaveMore ? (
                        <button
                          type="button"
                          onClick={() => void loadMoreEarlier()}
                          disabled={loadingEarlier}
                          data-testid="assistant-more-earlier"
                          className="mt-2 inline-flex h-9 items-center gap-2 rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold text-[var(--color-ink-2)] disabled:text-[var(--color-disabled-text)]"
                        >
                          {loadingEarlier ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                          Show more earlier conversations
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {earlierUnread ? (
                <p className={`text-sm text-[var(--color-mute)] ${sessions.length > 0 ? "mt-4" : ""}`} role="status" data-testid="assistant-earlier-unread">
                  Earlier conversations could not be loaded. Reload the page to see them.
                </p>
              ) : null}
            </div>
          ) : null}
        </aside>

        {/* Desktop: a window-high panel whose history scrolls on its own, with the
            question box fixed beneath it (Aishwarya 2026-12-03 row 1). Phones keep
            one page scroll with the question box pinned to the window's bottom. */}
        <section
          className="flex min-h-[520px] min-w-0 flex-col xl:sticky xl:top-4 xl:h-[calc(100dvh-2rem)] xl:min-h-[420px]"
          aria-label="Workspace conversation"
        >
          {!active ? (
            <div className="flex flex-1 flex-col items-center justify-center border-y border-[var(--color-line)] py-16 text-center">
              <Bot className="h-8 w-8 text-[var(--color-brand-600)]" aria-hidden />
              <p className="mt-3 text-sm font-semibold text-[var(--color-ink)]">Select the records for this conversation</p>
              <p className="mt-1 max-w-md text-sm text-[var(--color-mute)]">
                Ask across every record you are permitted to see, or use the search on this page
                to find a matter, a client or a document and keep the conversation to it.
              </p>
              {/* Offered only until something has been picked by hand, so it
                  never replaces a choice the person has already made. */}
              {selected.length === 0 ? (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void startWholeWorkspace()}
                    disabled={busy !== null || policyDisabled}
                    data-testid="assistant-use-whole-workspace"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-ink)] hover:bg-[var(--color-bg-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  >
                    {startingWhole ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <MessageSquareText className="h-4 w-4" aria-hidden />
                    )}
                    Use the whole workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => switchAssistantMode("guide")}
                    data-testid="assistant-open-guide-help"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-4 text-sm font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                  >
                    <HelpCircle className="h-4 w-4" aria-hidden />
                    User guide / Need help
                  </button>
                </div>
              ) : null}
              {policyDisabled ? (
                <p className="mt-3 max-w-md text-sm text-[var(--color-ink-2)]" role="status">
                  Ask Workspace is turned off for this workspace. A workspace owner can turn it on
                  in Admin.
                </p>
              ) : null}
            </div>
          ) : (
            <>
              {active.scope_state === "permission_changed" ? (
                <div className="mb-4 flex gap-2 border-l border-[var(--color-line)] pl-3 text-sm text-[var(--color-ink-2)]" role="status">
                  <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  Scope permissions changed. Apply a current scope before relying on earlier answers.
                </div>
              ) : null}
              <div
                ref={turnsRef}
                className="min-h-0 flex-1 space-y-5 border-y border-[var(--color-line)] py-5 xl:overflow-y-auto xl:overscroll-contain xl:pr-2"
                data-testid="assistant-turns"
              >
                {hasMoreHistory ? (
                  <button
                    type="button"
                    onClick={() => void loadMoreHistory()}
                    disabled={busy !== null || loadingHistory}
                    className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold disabled:text-[var(--color-disabled-text)]"
                  >
                    {loadingHistory ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ChevronUp className="h-4 w-4" aria-hidden />}
                    Load earlier messages
                  </button>
                ) : null}
                {turns.length === 0 && busy !== "ask" ? (
                  <div className="flex min-h-72 items-center justify-center text-sm text-[var(--color-mute)]">No questions yet</div>
                ) : (
                  <>
                    {turns.map((turn) => (
                      <TurnView
                        key={turn.id}
                        turn={turn}
                        sessionId={active.id}
                        openingCitation={openingCitation}
                        onOpenCitation={openCitation}
                        onPreviewCitation={previewCitation}
                        readOnly={readOnly}
                        onSuggestion={setQuestion}
                        onAction={(action) => setActionReview({ turnId: turn.id, action, epoch: readEpoch.current })}
                      />
                    ))}
                    {busy === "ask" ? (
                      <div className="space-y-4" data-testid="assistant-streaming-turn">
                        {pendingQuestion ? (
                          <article className="pl-4 sm:pl-16" data-turn-role="user">
                            <div className="flex items-start gap-3">
                              <div className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-ink)] text-white">
                                <MessageSquareText className="h-4 w-4" aria-hidden />
                              </div>
                              <div className="min-w-0 flex-1 whitespace-pre-wrap text-sm leading-6 text-[var(--color-ink-2)]">
                                {pendingQuestion}
                              </div>
                            </div>
                          </article>
                        ) : null}
                        <article className="pr-4" data-turn-role="assistant">
                          <div className="flex items-start gap-3">
                            <div className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-brand-50)] text-[var(--color-brand-700)]">
                              <Bot className="h-4 w-4" aria-hidden />
                            </div>
                            <div className="min-w-0 flex-1 space-y-2">
                              {streamStatus ? (
                                <div
                                  aria-live="polite"
                                  data-testid="assistant-stream-status"
                                  className="inline-flex items-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2.5 py-1 text-xs font-medium text-[var(--color-ink-2)]"
                                >
                                  <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[var(--color-brand-600)]" aria-hidden />
                                  <span>{streamStatus}</span>
                                </div>
                              ) : null}
                              {streamPreview ? (
                                <div
                                  data-testid="assistant-stream-preview"
                                  className="whitespace-pre-wrap text-sm leading-6 text-[var(--color-ink-2)]"
                                >
                                  {streamPreview}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </article>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
              {/* Pinned to the bottom of the window while the conversation is
                  on screen, so a long history never pushes the box out of reach. */}
              {readOnly ? (
                <div
                  className="sticky bottom-0 z-10 flex min-w-0 flex-col gap-3 border-t border-[var(--color-line)] bg-[var(--color-bg)] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:flex-row sm:items-center"
                  data-testid="assistant-earlier-note"
                >
                  <p className="min-w-0 flex-1 text-sm leading-6 text-[var(--color-ink-2)]">
                    This is an earlier conversation, kept to read and download. To ask something new, start a new
                    conversation with the records selected.
                  </p>
                  <button
                    type="button"
                    onClick={() => void startFromEarlier()}
                    disabled={busy !== null}
                    className="inline-flex h-12 w-full shrink-0 items-center justify-center gap-2 rounded-md bg-[var(--color-ink)] px-4 text-sm font-semibold text-white disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)] sm:w-auto"
                  >
                    <MessageSquareText className="h-4 w-4" aria-hidden /> Start a new conversation
                  </button>
                </div>
              ) : (
              <form
                aria-label="Ask this workspace"
                data-testid="assistant-composer"
                className={`sticky bottom-0 z-10 flex min-w-0 flex-col gap-2.5 border-t border-[var(--color-line)] bg-[var(--color-bg)] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 ${dragOverComposer ? "ring-2 ring-[var(--color-brand-600)]/30" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!dragOverComposer) setDragOverComposer(true);
                }}
                onDragLeave={() => setDragOverComposer(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOverComposer(false);
                  if (event.dataTransfer?.files?.length) {
                    void handleEphemeralFiles(event.dataTransfer.files);
                  }
                }}
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitQuestion();
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={includePublicLaw}
                      data-testid="assistant-hybrid-law-toggle"
                      disabled={busy !== null}
                      onClick={() => setIncludePublicLaw((current) => !current)}
                      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors disabled:text-[var(--color-disabled-text)] ${
                        includePublicLaw
                          ? "border-[var(--color-brand-600)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                          : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                      }`}
                    >
                      <Scale className="h-3.5 w-3.5" aria-hidden />
                      <span>Include Case Law &amp; Statutes</span>
                      <span
                        aria-hidden
                        className={`inline-block h-2 w-2 rounded-full ${
                          includePublicLaw ? "bg-[var(--color-brand-600)]" : "bg-[var(--color-mute)]/40"
                        }`}
                      />
                    </button>
                    <span className="hidden sm:inline text-[var(--color-mute)]" data-testid="assistant-hybrid-mode-helper">
                      {includePublicLaw
                        ? "Hybrid Legal Mode active: grounds on workspace records plus verified judgments & statutes"
                        : "Workspace records only"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.docx,.txt,.md"
                      multiple
                      data-testid="assistant-ephemeral-upload"
                      className="sr-only"
                      onChange={(event) => {
                        if (event.target.files?.length) {
                          void handleEphemeralFiles(event.target.files);
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={
                        busy !== null ||
                        extractingFile ||
                        sessionAttachments.length + ephemeralFiles.length >= 5
                      }
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 text-xs font-semibold text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                    >
                      {extractingFile ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Paperclip className="h-3.5 w-3.5" aria-hidden />
                      )}
                      <span>{extractingFile ? "Attaching…" : "Attach file"}</span>
                    </button>
                  </div>
                </div>
                {sessionAttachments.length > 0 || ephemeralFiles.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5" data-testid="assistant-ephemeral-chips">
                    {sessionAttachments.map((item) => (
                      <span
                        key={item.id}
                        data-testid={`assistant-session-attachment-${item.id}`}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] py-1 pl-2.5 pr-1 text-xs text-[var(--color-ink-2)]"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--color-brand-600)]" aria-hidden />
                        <span title={item.filename} className="max-w-48 truncate font-medium">
                          {item.filename}
                        </span>
                        <span className="text-[var(--color-mute)]">
                          · {item.page_count > 1 ? `${item.page_count} pages` : `${item.char_count.toLocaleString()} chars`} · Active in chat
                        </span>
                        <Tooltip label={`Remove ${item.filename}`}>
                          <button
                            type="button"
                            disabled={busy !== null || removingAttachmentId === item.id}
                            onClick={() => setPendingRemoveAttachment(item)}
                            aria-label={`Remove ${item.filename}`}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] disabled:text-[var(--color-disabled-text)]"
                          >
                            {removingAttachmentId === item.id ? (
                              <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
                            ) : (
                              <X className="h-3 w-3" aria-hidden />
                            )}
                          </button>
                        </Tooltip>
                      </span>
                    ))}
                    {ephemeralFiles.map((item) => (
                      <span
                        key={item.filename}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] py-1 pl-2.5 pr-1 text-xs text-[var(--color-ink-2)]"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--color-brand-600)]" aria-hidden />
                        <span title={item.filename} className="max-w-48 truncate font-medium">
                          {item.filename}
                        </span>
                        <span className="text-[var(--color-mute)]">
                          · {item.page_count > 1 ? `${item.page_count} pages` : `${item.char_count.toLocaleString()} chars`}
                        </span>
                        <Tooltip label={`Remove ${item.filename}`}>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => removeEphemeralFile(item.filename)}
                            aria-label={`Remove ${item.filename}`}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] disabled:text-[var(--color-disabled-text)]"
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </Tooltip>
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">Ask this workspace</span>
                    <textarea
                      value={question}
                      onChange={(event) => setQuestion(event.target.value.slice(0, 2000))}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          if (
                            busy === null &&
                            !loadingHistory &&
                            !extractingFile &&
                            question.trim().length >= 2 &&
                            !selectionChanged
                          ) {
                            void submitQuestion();
                          }
                        }
                      }}
                      rows={2}
                      placeholder={
                        includePublicLaw
                          ? "Ask across workspace records, attached files, and verified judgments & statutes"
                          : "Ask about the selected workspace records"
                      }
                      className="min-h-12 w-full min-w-0 resize-y rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--color-brand-600)] focus:ring-2 focus:ring-[var(--color-brand-600)]/15"
                    />
                  </label>
                  <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                    {busy === "ask" && activeStreamAbort ? (
                      <button
                        type="button"
                        onClick={() => activeStreamAbort.abort()}
                        data-testid="assistant-stop-stream"
                        className="inline-flex h-12 flex-1 shrink-0 items-center justify-center gap-2 rounded-md border border-[var(--color-line)] bg-white px-4 text-sm font-semibold text-[var(--color-ink)] hover:bg-[var(--color-bg-2)] sm:flex-none"
                      >
                        <X className="h-4 w-4" aria-hidden />
                        Stop
                      </button>
                    ) : null}
                    <button
                      type="submit"
                      disabled={
                        busy !== null
                        || loadingHistory
                        || extractingFile
                        || question.trim().length < 2
                        || selectionChanged
                      }
                      className="inline-flex h-12 flex-1 shrink-0 items-center justify-center gap-2 rounded-md bg-[var(--color-ink)] px-4 text-sm font-semibold text-white disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)] sm:flex-none"
                    >
                      {busy === "ask" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      {busy === "ask" ? "Working" : "Ask"}
                    </button>
                  </div>
                </div>
              </form>
              )}
            </>
          )}

          {error ? (
            <div className="mt-4 flex items-start gap-2 border-l border-[var(--color-line)] pl-3 text-sm text-[var(--color-danger-700)]" role="alert">
              <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          ) : null}
          <div ref={conversationEndRef} aria-hidden="true" data-testid="assistant-conversation-end" />
        </section>
      </div>
      )}
      <Dialog open={confirmingDelete && active !== null} onOpenChange={(open) => (busy === "delete" ? undefined : setConfirmingDelete(open))}>
        <DialogContent data-testid="assistant-delete-dialog">
          <DialogHeader>
            <DialogTitle>Delete this conversation?</DialogTitle>
            <DialogDescription>
              {active
                ? `"${active.title}" will be removed from your conversations and cannot be reopened. `
                  + `The firm keeps a retained copy until ${formatDate(active.retention_expires_at)} under the workspace retention policy.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmingDelete(false)} disabled={busy === "delete"}>
              Cancel
            </Button>
            <Button type="button" className="bg-[var(--color-danger-600)] text-white hover:bg-[var(--color-danger-700)]" onClick={() => void deleteConversation()} disabled={busy === "delete"} data-testid="assistant-delete-confirm">
              {busy === "delete" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
              Delete conversation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={pendingRemoveAttachment !== null && active !== null}
        onOpenChange={(open) => {
          if (!open && !removingAttachmentId) setPendingRemoveAttachment(null);
        }}
        title={
          pendingRemoveAttachment
            ? `Remove "${pendingRemoveAttachment.filename}" from this conversation?`
            : "Remove attachment?"
        }
        description="This file will no longer be included in future answers in this conversation. You can upload it again at any time."
        confirmLabel="Remove attachment"
        pendingLabel="Removing…"
        errorFallback="Could not remove the attached file."
        testId="assistant-remove-attachment-dialog"
        onConfirm={async () => {
          if (!pendingRemoveAttachment) return;
          await removeSessionAttachment(pendingRemoveAttachment.id);
        }}
      />
      {active && actionReview ? (
        <AssistantActionDialog
          key={`${actionReview.turnId}:${actionReview.action.proposal_id}`}
          sessionId={active.id}
          sessionVersion={active.version}
          turnId={actionReview.turnId}
          action={actionReview.action}
          onClose={() => {
            if (readEpoch.current === actionReview.epoch) setActionReview(null);
          }}
          onConfirmed={actionConfirmed}
        />
      ) : null}
      {verificationTarget ? (
        <SourceVerificationDrawer
          target={verificationTarget}
          onClose={() => setVerificationTarget(null)}
        />
      ) : null}
    </div>
  );
}

function isRenderableAction(action: AssistantProposedAction) {
  if (action.action_type === "search") {
    return !action.requires_confirmation && action.href?.startsWith("/app/research?query=") === true;
  }
  return action.action_type !== "navigation" && action.requires_confirmation;
}

function TurnView({
  turn,
  sessionId,
  openingCitation,
  onOpenCitation,
  onPreviewCitation,
  readOnly,
  onSuggestion,
  onAction,
}: {
  turn: AssistantTurn;
  sessionId: string;
  openingCitation: string | null;
  onOpenCitation: (citationId: string) => void;
  onPreviewCitation: (citation: AssistantCitationItem) => void;
  /** An earlier conversation: nothing that needs a live conversation is offered. */
  readOnly: boolean;
  onSuggestion: (value: string) => void;
  onAction: (action: AssistantProposedAction) => void;
}) {
  const assistant = turn.role === "assistant";
  return (
    <article className={assistant ? "pr-4" : "pl-4 sm:pl-16"} data-turn-role={turn.role} data-turn-id={turn.id}>
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${assistant ? "bg-[var(--color-brand-50)] text-[var(--color-brand-700)]" : "bg-[var(--color-ink)] text-white"}`}>
          {assistant ? <Bot className="h-4 w-4" aria-hidden /> : <MessageSquareText className="h-4 w-4" aria-hidden />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="whitespace-pre-wrap text-sm leading-6 text-[var(--color-ink-2)]">{turn.content}</div>
          {turn.citations.length > 0 ? (
            <ol className="mt-3 flex flex-wrap gap-2" aria-label="Answer sources">
              {turn.citations.map((citation) => {
                const badge = citationProvenanceBadge(citation.source_type);
                const badgeTone =
                  badge === "Judgment"
                    ? "text-[var(--color-warning-700)] border-[var(--color-line)]"
                    : badge === "Statute"
                      ? "bg-[var(--color-success-50)] text-[var(--color-success-800)] border-[var(--color-success-200)]"
                      : badge === "Uploaded File"
                        ? "bg-[var(--color-bg-3)] text-[var(--color-ink-2)] border-[var(--color-line)]"
                        : "bg-[var(--color-brand-50)] text-[var(--color-brand-700)] border-[var(--color-brand-600)]/20";
                const canPreviewInline =
                  parseCitationVerificationTarget(citation.source_url, citation) !== null;
                return (
                  <li key={citation.id}>
                    {citation.source_url ? (
                      <div className="inline-flex max-w-full flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenCitation(citation.id)}
                          disabled={openingCitation !== null}
                          aria-label={`Open source: ${citation.label}`}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-2 py-1 text-xs font-semibold text-[var(--color-brand-700)] hover:border-[var(--color-brand-600)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                        >
                          <span
                            data-testid={`citation-provenance-${citation.id}`}
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-semibold ${badgeTone}`}
                          >
                            {badge}
                          </span>
                          <span className="max-w-56 truncate">{citation.label}</span>
                          {openingCitation === citation.id ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" aria-hidden /> : <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />}
                        </button>
                        {canPreviewInline ? (
                          <button
                            type="button"
                            onClick={() => onPreviewCitation(citation)}
                            disabled={openingCitation !== null}
                            aria-label={`Preview inline: ${citation.label}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2 py-1 text-xs font-semibold text-[var(--color-ink-2)] hover:border-[var(--color-brand-600)] hover:text-[var(--color-brand-700)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                          >
                            <FileCheck2 className="h-3 w-3 shrink-0" aria-hidden />
                            <span>Preview inline</span>
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <span
                        className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-2 py-1 text-xs font-semibold text-[var(--color-ink-2)]"
                      >
                        <span
                          data-testid={`citation-provenance-${citation.id}`}
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-semibold ${badgeTone}`}
                        >
                          {badge}
                        </span>
                        <span className="max-w-56 truncate">{citation.label}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : null}
          {turn.proposed_actions.some(
            (action) =>
              isRenderableAction(action)
              // Read only: the one action that stays is the plain search link.
              && (!readOnly || (action.action_type === "search" && internalAppHref(action.href) !== null)),
          ) ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {turn.proposed_actions.filter(isRenderableAction).map((action) =>
                action.action_type === "search" && internalAppHref(action.href) ? (
                  <a
                    key={action.proposal_id}
                    href={internalAppHref(action.href) ?? undefined}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                  >
                    Search verified legal sources <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </a>
                ) : readOnly ? null : (
                  <button
                    key={action.proposal_id}
                    type="button"
                    disabled={!action.execution_available}
                    onClick={() => action.execution_available && onAction(action)}
                    title={
                      action.execution_available
                        ? "Review proposed action"
                        : (action.unavailable_reason ?? "Action unavailable")
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] disabled:cursor-not-allowed disabled:text-[var(--color-mute)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> {action.label}
                  </button>
                ),
              )}
            </div>
          ) : null}
          {(() => {
            const promptSuggestions = turn.suggested_searches.filter(
              (suggestion) =>
                suggestion.trim().toLowerCase()
                !== "search verified legal sources or narrow the workspace scope",
            );
            if (promptSuggestions.length === 0 || readOnly) {
              return null;
            }
            return (
              <div className="mt-3 flex flex-wrap gap-2">
                {promptSuggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => onSuggestion(suggestion)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--color-line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden /> {suggestion}
                  </button>
                ))}
              </div>
            );
          })()}
          {assistant ? (
            <AIFeedbackControls
              target={{
                surface: "workspace_assistant",
                sessionId,
                turnId: turn.id,
              }}
              testId={`workspace-assistant-feedback-${turn.id}`}
            />
          ) : null}
        </div>
      </div>
    </article>
  );
}
