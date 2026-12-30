import React, { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ActionChip,
  ChamberIcon,
  ConfirmSheet,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useToast,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import type {
  AiResearchRepository,
  AssistantCitation,
  AssistantScopeOption,
  AssistantSessionAttachmentRecord,
  AssistantSessionSummary,
  AssistantTurn,
} from "../../domain/ai-research";
import { filterAssistantSuggestions } from "../../domain/dec22-parity";
import { errorStatus, mutationFailureMessage, readFailure } from "../../domain/repository";
import { pickBoundedDocumentBytes } from "../../files/native";
import { useResource } from "../useResource";

const MAX_ASSISTANT_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ASSISTANT_ATTACHMENT_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "text/plain",
  "text/markdown",
  "text/csv",
  "image/png",
  "image/jpeg",
];

function extractErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const code = (error as Record<string, unknown>).code;
  return typeof code === "string" && code.trim() ? code.trim() : null;
}

export type AssistantScreenProps = {
  repo: AiResearchRepository;
  companyId: string;
  companyName: string;
  capabilities?: string[];
  initialScope?: { scope_type: "matter"; scope_id: string; label: string };
  initialSessionId?: string;
  backHandler?: MutableRefObject<(() => boolean) | null>;
  onActiveChatChange?: (open: boolean) => void;
  openMatter?: (matterId: string) => void;
  openAuthority?: (authorityId: string) => void;
};

type CitationNavTarget =
  | { kind: "matter"; id: string }
  | { kind: "authority"; id: string };

function decodePathSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function resolveCitationTarget(cit: AssistantCitation): CitationNavTarget | null {
  if (cit.matter_id) return { kind: "matter", id: cit.matter_id };
  if (cit.authority_id) return { kind: "authority", id: cit.authority_id };
  if (cit.source_url) {
    const matterMatch = cit.source_url.match(/^\/app\/matters\/([^/?#]+)/);
    if (matterMatch?.[1]) {
      return { kind: "matter", id: decodePathSegment(matterMatch[1]) };
    }
    const authMatch = cit.source_url.match(/^\/app\/research\/authorities\/([^/?#]+)/);
    if (authMatch?.[1]) {
      return { kind: "authority", id: decodePathSegment(authMatch[1]) };
    }
  }
  const refId = cit.record_id || cit.source_id;
  if (!refId) return null;
  const sourceType = (cit.source_type || "").toLowerCase();
  if (
    sourceType === "matter" ||
    (sourceType.startsWith("matter_") && sourceType !== "matter_document")
  ) {
    return { kind: "matter", id: refId };
  }
  if (
    sourceType === "authority" ||
    sourceType === "authority_document" ||
    sourceType === "judgment"
  ) {
    return { kind: "authority", id: refId };
  }
  return null;
}

type SelectedAssistantScope = {
  scope_type: AssistantScopeOption["scope_type"];
  scope_id: string;
  label: string;
};

export function addAssistantScope(
  current: SelectedAssistantScope[],
  option: SelectedAssistantScope,
): SelectedAssistantScope[] {
  if (option.scope_type === "tenant") {
    return [option];
  }
  const withoutTenant = current.filter((item) => item.scope_type !== "tenant");
  if (
    withoutTenant.some(
      (item) =>
        item.scope_type === option.scope_type &&
        item.scope_id === option.scope_id,
    )
  ) {
    return withoutTenant;
  }
  return [...withoutTenant, option];
}

export function removeAssistantScope(
  current: SelectedAssistantScope[],
  target: Pick<SelectedAssistantScope, "scope_type" | "scope_id">,
  fallbackTenantScope: SelectedAssistantScope,
): SelectedAssistantScope[] {
  const remaining = current.filter(
    (item) =>
      !(
        item.scope_type === target.scope_type &&
        item.scope_id === target.scope_id
      ),
  );
  if (remaining.length === 0 && target.scope_type !== "tenant") {
    return [fallbackTenantScope];
  }
  return remaining;
}

export function AssistantScreen({
  repo,
  companyId,
  companyName,
  capabilities,
  initialScope,
  initialSessionId,
  backHandler,
  onActiveChatChange,
  openMatter,
  openAuthority,
}: AssistantScreenProps) {
  const toast = useToast();
  const canUseAssistant = Boolean(capabilities?.includes("ai:generate"));

  const [statusFilter, setStatusFilter] = useState<"active" | "archived">("active");
  const [sessionSearch, setSessionSearch] = useState("");
  const [extraSessions, setExtraSessions] = useState<AssistantSessionSummary[]>([]);
  const [sessionsCursor, setSessionsCursor] = useState<string | null>(null);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  const sessionsEpochRef = useRef(0);
  const loadingMoreSessionsRef = useRef(false);
  const loadMoreSessionsAbortRef = useRef<AbortController | null>(null);

  const [activeSession, setActiveSession] = useState<AssistantSessionSummary | null>(null);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [turnsCursor, setTurnsCursor] = useState<string | null>(null);
  const [hasMoreTurns, setHasMoreTurns] = useState(false);
  const [loadingEarlierTurns, setLoadingEarlierTurns] = useState(false);
  const [loadingTurns, setLoadingTurns] = useState(false);
  const [turnsError, setTurnsError] = useState<string | null>(null);
  const [initialRetryNonce, setInitialRetryNonce] = useState(0);
  const [question, setQuestion] = useState("");
  const [includePublicLaw, setIncludePublicLaw] = useState(false);
  const [optimisticPrompt, setOptimisticPrompt] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  // Bug-005A: persisted chat attachments & mid-chat scope editing
  const [sessionAttachments, setSessionAttachments] = useState<AssistantSessionAttachmentRecord[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<string | null>(null);
  const [manageScopeOpen, setManageScopeOpen] = useState(false);
  const [editScopes, setEditScopes] = useState<SelectedAssistantScope[]>([]);
  const [editScopeQuery, setEditScopeQuery] = useState("");
  const [editScopeResults, setEditScopeResults] = useState<AssistantScopeOption[]>([]);
  const [savingScope, setSavingScope] = useState(false);
  const [scopeEditError, setScopeEditError] = useState<string | null>(null);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const sessionEpochRef = useRef(0);
  const sessionAbortRef = useRef<AbortController | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);
  const scopeLabelsRef = useRef<Map<string, string>>(new Map());

  const defaultTenantScope: SelectedAssistantScope = {
    scope_type: "tenant",
    scope_id: companyId,
    label: `${companyName} (Workspace)`,
  };
  scopeLabelsRef.current.set(`tenant:${companyId}`, defaultTenantScope.label);
  if (initialScope) {
    scopeLabelsRef.current.set(
      `${initialScope.scope_type}:${initialScope.scope_id}`,
      initialScope.label,
    );
  }

  const resolveScopeLabel = (sc: {
    scope_type: AssistantScopeOption["scope_type"];
    scope_id: string;
    label?: string | null;
  }): string => {
    const key = `${sc.scope_type}:${sc.scope_id}`;
    if (sc.label?.trim()) {
      scopeLabelsRef.current.set(key, sc.label.trim());
      return sc.label.trim();
    }
    const cached = scopeLabelsRef.current.get(key);
    if (cached) return cached;
    if (sc.scope_type === "tenant") return defaultTenantScope.label;
    return formatEnumLabel(sc.scope_type);
  };

  // New session modal — auto-open when navigated from a Matter with initialScope
  const [createOpen, setCreateOpen] = useState(Boolean(initialScope));
  const [newTitle, setNewTitle] = useState(
    initialScope ? `Questions on ${initialScope.label}` : "",
  );
  const [scopeQuery, setScopeQuery] = useState("");
  const [scopeResults, setScopeResults] = useState<AssistantScopeOption[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<SelectedAssistantScope[]>(
    initialScope ? [{ ...initialScope }] : [defaultTenantScope],
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Notify shell to hide bottom tab bar during focused chat & unify Back navigation
  useEffect(() => {
    onActiveChatChange?.(Boolean(activeSession));
    return () => {
      onActiveChatChange?.(false);
    };
  }, [activeSession, onActiveChatChange]);

  useEffect(() => {
    if (!backHandler) return;
    if (manageScopeOpen) {
      backHandler.current = () => {
        if (savingScope) return true;
        setManageScopeOpen(false);
        setScopeEditError(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    if (confirmArchive) {
      backHandler.current = () => {
        if (archiving) return true;
        setConfirmArchive(false);
        setArchiveError(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    if (activeSession) {
      backHandler.current = () => {
        sessionEpochRef.current += 1;
        sessionAbortRef.current?.abort();
        sessionAbortRef.current = null;
        askAbortRef.current?.abort();
        askAbortRef.current = null;
        setConfirmArchive(false);
        setArchiveError(null);
        setArchiving(false);
        setManageScopeOpen(false);
        setScopeEditError(null);
        setSessionAttachments([]);
        setUploadingAttachment(false);
        setDeletingAttachmentId(null);
        setActiveSession(null);
        setTurns([]);
        setTurnsCursor(null);
        setHasMoreTurns(false);
        setLoadingTurns(false);
        setSending(false);
        setOptimisticPrompt(null);
        setTurnsError(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    backHandler.current = null;
  }, [backHandler, activeSession, confirmArchive, archiving, manageScopeOpen, savingScope]);

  const sessions = useResource(
    `assistant-sessions:${statusFilter}`,
    (signal) => repo.listAssistantSessions(statusFilter, null, signal),
  );
  useEffect(() => {
    sessionsEpochRef.current += 1;
    loadMoreSessionsAbortRef.current?.abort();
    loadMoreSessionsAbortRef.current = null;
    loadingMoreSessionsRef.current = false;
    setLoadingMoreSessions(false);
    if (sessions.resource.state === "ready") {
      setExtraSessions([]);
      setSessionsCursor(sessions.resource.data.next_cursor);
    }
  }, [statusFilter, sessions.resource]);

  const loadSessionAttachmentsSafe = async (
    sessionId: string,
    embedded?: AssistantSessionAttachmentRecord[],
    signal?: AbortSignal,
  ): Promise<AssistantSessionAttachmentRecord[]> => {
    if (typeof repo.listAssistantSessionAttachments === "function") {
      try {
        return await repo.listAssistantSessionAttachments(sessionId, signal);
      } catch {
        return embedded ?? [];
      }
    }
    return embedded ?? [];
  };

  const openSession = async (session: AssistantSessionSummary) => {
    const epoch = ++sessionEpochRef.current;
    sessionAbortRef.current?.abort();
    askAbortRef.current?.abort();
    askAbortRef.current = null;
    const ctrl = new AbortController();
    sessionAbortRef.current = ctrl;
    setConfirmArchive(false);
    setArchiveError(null);
    setArchiving(false);
    setManageScopeOpen(false);
    setScopeEditError(null);
    setUploadingAttachment(false);
    setDeletingAttachmentId(null);
    setSessionAttachments(session.attachments ?? []);
    setActiveSession(session);
    setLoadingTurns(true);
    setSending(false);
    setOptimisticPrompt(null);
    setTurnsError(null);
    setTurns([]);
    setTurnsCursor(null);
    setHasMoreTurns(false);
    try {
      const [fresh, loaded] = await Promise.all([
        repo.getAssistantSession(session.id, ctrl.signal),
        repo.listAssistantTurns(session.id, { latest: true, limit: 50 }, ctrl.signal),
      ]);
      const attachments =
        fresh.attachments && fresh.attachments.length > 0
          ? fresh.attachments
          : await loadSessionAttachmentsSafe(session.id, fresh.attachments, ctrl.signal);
      if (sessionEpochRef.current !== epoch || ctrl.signal.aborted) return;
      setActiveSession(fresh);
      setSessionAttachments(attachments);
      setTurns(loaded.items);
      setTurnsCursor(loaded.next_cursor);
      setHasMoreTurns(loaded.has_more);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 80);
    } catch (err) {
      if (sessionEpochRef.current !== epoch || ctrl.signal.aborted) return;
      setTurnsError(readFailure(err).message);
    } finally {
      if (sessionEpochRef.current === epoch) {
        if (sessionAbortRef.current === ctrl) sessionAbortRef.current = null;
        setLoadingTurns(false);
      }
    }
  };

  const openedInitialSession = useRef<string | null>(null);
  useEffect(() => {
    if (!initialSessionId || openedInitialSession.current === initialSessionId) return;
    openedInitialSession.current = initialSessionId;
    let settled = false;
    const epoch = ++sessionEpochRef.current;
    sessionAbortRef.current?.abort();
    const ctrl = new AbortController();
    sessionAbortRef.current = ctrl;
    setLoadingTurns(true);
    setTurnsError(null);
    void Promise.all([
      repo.getAssistantSession(initialSessionId, ctrl.signal),
      repo.listAssistantTurns(initialSessionId, { latest: true, limit: 50 }, ctrl.signal),
    ])
      .then(async ([fresh, loaded]) => {
        const attachments =
          fresh.attachments && fresh.attachments.length > 0
            ? fresh.attachments
            : await loadSessionAttachmentsSafe(initialSessionId, fresh.attachments, ctrl.signal);
        if (sessionEpochRef.current !== epoch || ctrl.signal.aborted) return;
        settled = true;
        setActiveSession(fresh);
        setSessionAttachments(attachments);
        setTurns(loaded.items);
        setTurnsCursor(loaded.next_cursor);
        setHasMoreTurns(loaded.has_more);
      })
      .catch((err) => {
        if (sessionEpochRef.current === epoch && !ctrl.signal.aborted) {
          settled = true;
          setTurnsError(readFailure(err).message);
        }
      })
      .finally(() => {
        if (sessionEpochRef.current === epoch) {
          if (sessionAbortRef.current === ctrl) sessionAbortRef.current = null;
          setLoadingTurns(false);
        }
      });
    return () => {
      ctrl.abort();
      if (!settled && openedInitialSession.current === initialSessionId) {
        openedInitialSession.current = null;
      }
    };
  }, [initialSessionId, initialRetryNonce, repo]);

  const loadEarlierTurns = async () => {
    if (!activeSession || !turnsCursor || loadingEarlierTurns) return;
    const epoch = sessionEpochRef.current;
    setLoadingEarlierTurns(true);
    try {
      const earlier = await repo.listAssistantTurns(activeSession.id, {
        latest: false,
        cursor: turnsCursor,
        limit: 50,
      });
      if (sessionEpochRef.current !== epoch) return;
      setTurns((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        const prepended = earlier.items.filter((t) => !seen.has(t.id));
        return [...prepended, ...prev];
      });
      setTurnsCursor(earlier.next_cursor);
      setHasMoreTurns(earlier.has_more);
    } catch (err) {
      if (sessionEpochRef.current !== epoch) return;
      setTurnsError(readFailure(err).message);
    } finally {
      if (sessionEpochRef.current === epoch) {
        setLoadingEarlierTurns(false);
      }
    }
  };

  useEffect(() => {
    return () => {
      sessionEpochRef.current += 1;
      sessionAbortRef.current?.abort();
      sessionAbortRef.current = null;
      askAbortRef.current?.abort();
      askAbortRef.current = null;
      sessionsEpochRef.current += 1;
      loadMoreSessionsAbortRef.current?.abort();
      loadMoreSessionsAbortRef.current = null;
    };
  }, []);

  const cancelAsk = () => {
    askAbortRef.current?.abort();
    askAbortRef.current = null;
  };

  const syncActiveSessionVersion = async (sessionId: string, epoch: number) => {
    try {
      const [fresh, loaded] = await Promise.all([
        repo.getAssistantSession(sessionId),
        repo.listAssistantTurns(sessionId, { latest: true, limit: 50 }),
      ]);
      if (sessionEpochRef.current !== epoch) return;
      setActiveSession(fresh);
      if (fresh.attachments) {
        setSessionAttachments(fresh.attachments);
      }
      setTurns(loaded.items);
      setTurnsCursor(loaded.next_cursor);
      setHasMoreTurns(loaded.has_more);
    } catch {
      // Keep the primary error banner visible if background sync fails.
    }
  };

  const handleAsk = async () => {
    if (!activeSession || sending) return;
    const text = question.trim();
    if (text.length < 2) return;
    const epoch = sessionEpochRef.current;
    const targetSessionId = activeSession.id;
    askAbortRef.current?.abort();
    const ctrl = new AbortController();
    askAbortRef.current = ctrl;
    setSending(true);
    setTurnsError(null);
    setOptimisticPrompt(text);
    setQuestion("");
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    try {
      const result = await repo.askAssistant(
        targetSessionId,
        activeSession.version,
        text,
        ctrl.signal,
        { includePublicLaw },
      );
      if (sessionEpochRef.current !== epoch || ctrl.signal.aborted) return;
      setActiveSession(result.session);
      if (result.session.attachments) {
        setSessionAttachments(result.session.attachments);
      }
      setTurns((prev) => [...prev, result.user_turn, result.assistant_turn]);
      setOptimisticPrompt(null);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      if (sessionEpochRef.current !== epoch) return;
      setOptimisticPrompt(null);
      setQuestion(text);
      if (ctrl.signal.aborted) {
        setTurnsError("Cancelled waiting for assistant response. Pull to refresh if it already saved.");
      } else {
        setTurnsError(mutationFailureMessage(err));
        const status = errorStatus(err);
        const code = extractErrorCode(err);
        if (
          status === 503 ||
          status === 409 ||
          code === "workspace_assistant_unavailable" ||
          code === "assistant_session_version_conflict"
        ) {
          // Resync session.version & turns so the next retry uses the server's incremented version
          // instead of cascading into HTTP 409 assistant_session_version_conflict (Bug-004).
          await syncActiveSessionVersion(targetSessionId, epoch);
        }
      }
    } finally {
      if (askAbortRef.current === ctrl) {
        askAbortRef.current = null;
      }
      if (sessionEpochRef.current === epoch) {
        setSending(false);
      }
    }
  };

  const runScopeSearch = async (queryText: string): Promise<AssistantScopeOption[]> => {
    const trimmed = queryText.trim();
    if (trimmed.length < 2) return [];
    const results =
      typeof repo.searchAssistantScopes === "function"
        ? await repo.searchAssistantScopes(trimmed, 12)
        : await repo.searchScopeOptions(trimmed);
    for (const opt of results) {
      scopeLabelsRef.current.set(`${opt.scope_type}:${opt.scope_id}`, opt.label);
    }
    return results;
  };

  const searchScopes = async () => {
    if (scopeQuery.trim().length < 2) return;
    try {
      setScopeResults(await runScopeSearch(scopeQuery));
    } catch {
      setScopeResults([]);
    }
  };

  const openManageScopes = () => {
    if (!activeSession) return;
    const currentScopes: SelectedAssistantScope[] = activeSession.scopes.length
      ? activeSession.scopes.map((sc) => ({
          scope_type: sc.scope_type,
          scope_id: sc.scope_id,
          label: resolveScopeLabel(sc),
        }))
      : [defaultTenantScope];
    setEditScopes(currentScopes);
    setEditScopeQuery("");
    setEditScopeResults([]);
    setScopeEditError(null);
    setManageScopeOpen(true);
  };

  const searchEditScopes = async () => {
    if (editScopeQuery.trim().length < 2) return;
    try {
      setEditScopeResults(await runScopeSearch(editScopeQuery));
    } catch {
      setEditScopeResults([]);
    }
  };

  const handleSaveScopes = async () => {
    if (!activeSession || savingScope) return;
    if (!editScopes.length) {
      setScopeEditError("Select at least one workspace or record scope.");
      return;
    }
    const epoch = sessionEpochRef.current;
    const targetSessionId = activeSession.id;
    setSavingScope(true);
    setScopeEditError(null);
    try {
      for (const sc of editScopes) {
        scopeLabelsRef.current.set(`${sc.scope_type}:${sc.scope_id}`, sc.label);
      }
      const updated = await repo.replaceAssistantScopes(
        targetSessionId,
        activeSession.version,
        editScopes.map(({ scope_type, scope_id }) => ({ scope_type, scope_id })),
      );
      if (sessionEpochRef.current !== epoch) return;
      setActiveSession(updated);
      setManageScopeOpen(false);
      toast.show("Conversation scope updated.", "success");
    } catch (err) {
      if (sessionEpochRef.current !== epoch) return;
      setScopeEditError(mutationFailureMessage(err));
      if (errorStatus(err) === 409) {
        await syncActiveSessionVersion(targetSessionId, epoch);
      }
    } finally {
      if (sessionEpochRef.current === epoch) {
        setSavingScope(false);
      }
    }
  };

  const handleAttachFile = async () => {
    if (!activeSession || uploadingAttachment || sending) return;
    const epoch = sessionEpochRef.current;
    const targetSessionId = activeSession.id;
    setUploadingAttachment(true);
    setTurnsError(null);
    try {
      const picked = await pickBoundedDocumentBytes({
        types: ASSISTANT_ATTACHMENT_MIME_TYPES,
        maxBytes: MAX_ASSISTANT_ATTACHMENT_BYTES,
      });
      if (!picked || sessionEpochRef.current !== epoch) return;
      const uploaded = await repo.uploadAssistantSessionAttachment(targetSessionId, {
        name: picked.name,
        mimeType: picked.mimeType,
        bytes: picked.bytes,
      });
      if (sessionEpochRef.current !== epoch) return;
      setSessionAttachments((prev) => [
        ...prev.filter((item) => item.id !== uploaded.id),
        uploaded,
      ]);
      toast.show(`Attached ${uploaded.filename} for follow-up turns.`, "success");
    } catch (err) {
      if (sessionEpochRef.current !== epoch) return;
      const msg = mutationFailureMessage(err, "Could not attach file to this conversation.");
      setTurnsError(msg);
      toast.show(msg, "danger");
    } finally {
      if (sessionEpochRef.current === epoch) {
        setUploadingAttachment(false);
      }
    }
  };

  const handleDeleteAttachment = async (attachmentId: string) => {
    if (!activeSession || deletingAttachmentId) return;
    const epoch = sessionEpochRef.current;
    setDeletingAttachmentId(attachmentId);
    setTurnsError(null);
    try {
      const remaining = await repo.deleteAssistantSessionAttachment(
        activeSession.id,
        attachmentId,
      );
      if (sessionEpochRef.current !== epoch) return;
      setSessionAttachments(remaining);
      toast.show("Attachment removed from conversation.", "info");
    } catch (err) {
      if (sessionEpochRef.current !== epoch) return;
      const msg = mutationFailureMessage(err, "Could not remove attachment.");
      setTurnsError(msg);
      toast.show(msg, "danger");
    } finally {
      if (sessionEpochRef.current === epoch) {
        setDeletingAttachmentId(null);
      }
    }
  };

  const handleCreate = async () => {
    if (creating) return;
    const title = newTitle.trim() || "Workspace enquiry";
    if (!selectedScopes.length) {
      setCreateError("Select at least one workspace or record scope.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      for (const sc of selectedScopes) {
        scopeLabelsRef.current.set(`${sc.scope_type}:${sc.scope_id}`, sc.label);
      }
      const created = await repo.createAssistantSession(
        title,
        selectedScopes.map(({ scope_type, scope_id }) => ({ scope_type, scope_id })),
      );
      setCreateOpen(false);
      setNewTitle("");
      toast.show("Conversation started.", "success");
      sessions.reload();
      await openSession(created);
    } catch (err) {
      setCreateError(mutationFailureMessage(err));
    } finally {
      setCreating(false);
    }
  };

  if (activeSession) {
    return (
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
      >
        <View
          style={{
            backgroundColor: colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
            paddingHorizontal: 16,
            paddingVertical: 10,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}
              >
                {activeSession.title}
              </Text>
              <Text style={styles.label}>
                {activeSession.scopes.length} pinned scope{activeSession.scopes.length === 1 ? "" : "s"} ·{" "}
                {formatEnumLabel(activeSession.status)}
              </Text>
            </View>
            {activeSession.status === "active" ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <ActionChip
                  testID="assistant-manage-scope-btn"
                  label="Manage scope"
                  icon="options-outline"
                  variant="outline"
                  disabled={sending || archiving}
                  onPress={openManageScopes}
                />
                <ActionChip
                  testID="assistant-archive-btn"
                  label="Archive"
                  icon="archive-outline"
                  variant="outline"
                  disabled={sending || archiving}
                  onPress={() => {
                    setArchiveError(null);
                    setConfirmArchive(true);
                  }}
                />
              </View>
            ) : null}
          </View>
          {activeSession.scopes.length > 0 ? (
            <View
              testID="assistant-active-scope-chips"
              style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
            >
              {activeSession.scopes.slice(0, 6).map((sc, i) => (
                <View
                  key={`${sc.scope_type}:${sc.scope_id}:${i}`}
                  style={{
                    backgroundColor: colors.tonal,
                    borderRadius: radii.pill,
                    paddingHorizontal: 9,
                    paddingVertical: 3,
                  }}
                >
                  <Text
                    style={{
                      color: colors.brand,
                      fontFamily: fonts.sansMedium,
                      fontSize: 12,
                    }}
                  >
                    {resolveScopeLabel(sc)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: 20 }]}
          refreshControl={
            <RefreshControl
              refreshing={loadingTurns}
              onRefresh={() => {
                if (activeSession && !sending) {
                  void openSession(activeSession);
                }
              }}
              tintColor={colors.brand}
              colors={[colors.brand]}
            />
          }
        >
          <InlineBanner
            tone="accent"
            message="AI responses are grounded strictly in your permitted workspace records and require lawyer review before relying on them."
          />

          {activeSession.scope_state === "permission_changed" ? (
            <InlineBanner
              tone="warning"
              title="Scope permissions changed"
              message="Start a new session if your workspace permissions changed since this conversation began."
            />
          ) : null}

          {turnsError ? <InlineBanner tone="danger" message={turnsError} /> : null}

          {hasMoreTurns && turnsCursor ? (
            <ActionChip
              label={loadingEarlierTurns ? "Loading earlier..." : "Load earlier messages"}
              variant="outline"
              fullWidth
              disabled={loadingEarlierTurns}
              onPress={() => void loadEarlierTurns()}
            />
          ) : null}

          {loadingTurns ? (
            <SkeletonRows count={3} />
          ) : turns.length === 0 && !optimisticPrompt ? (
            <Empty
              icon="chatbubbles-outline"
              title="Ask a question about your workspace"
              message="Ask about upcoming hearings, matter facts, obligations, or uploaded documents within this session's scope."
            />
          ) : (
            <>
              {turns.map((turn) => {
                const isUser = turn.role === "user";
                const hiddenByPermission = turn.render_status === "permission_changed";
                return (
                  <View
                    key={turn.id}
                    style={{
                      alignSelf: isUser ? "flex-end" : "stretch",
                      maxWidth: isUser ? "86%" : "100%",
                      backgroundColor: isUser ? colors.sidebar : colors.surface,
                      borderWidth: 1,
                      borderColor: isUser ? colors.sidebar : colors.line,
                                            borderRadius: radii.lg,
                      padding: 14,
                      gap: 8,
                    }}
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
                          color: isUser ? colors.sidebarMuted : colors.brand,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 12,
                          letterSpacing: 0,
                          flex: 1,
                          minWidth: 0,
                        }}
                      >
                        {isUser ? "You" : "Workspace Assistant"}
                      </Text>
                      {!isUser && turn.status !== "completed" ? (
                        <StatusMarker status={turn.status} />
                      ) : null}
                    </View>

                    <Text
                      selectable
                      style={{
                        color: isUser ? colors.surface : colors.ink,
                        fontFamily: fonts.sans,
                        fontSize: 15,
                        lineHeight: 22,
                      }}
                    >
                      {hiddenByPermission
                        ? "This response is hidden because record permissions changed."
                        : turn.content}
                    </Text>

                    {!isUser && !hiddenByPermission && turn.citations.length > 0 ? (
                      <View
                        style={{
                          borderTopWidth: 1,
                          borderTopColor: colors.lineSubtle,
                          paddingTop: 8,
                          gap: 6,
                        }}
                      >
                        <Text style={styles.sectionLabel}>
                          Cited sources ({turn.citations.length})
                        </Text>
                        {turn.citations.map((cit, i) => {
                          const navTarget = resolveCitationTarget(cit);
                          const onPressCitation =
                            navTarget?.kind === "matter" && openMatter
                              ? () => openMatter(navTarget.id)
                              : navTarget?.kind === "authority" && openAuthority
                                ? () => openAuthority(navTarget.id)
                                : undefined;
                          const citationContent = (
                            <>
                              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                <Text
                                  style={{
                                    color: colors.ink,
                                    fontFamily: fonts.sansSemiBold,
                                    fontSize: 13,
                                  }}
                                >
                                  [{i + 1}] {cit.label}
                                </Text>
                                {cit.excerpt ? (
                                  <Text style={[styles.label, { fontSize: 12 }]}>
                                    {cit.excerpt}
                                  </Text>
                                ) : null}
                              </View>
                              {onPressCitation ? (
                                <ChamberIcon
                                  name="chevron-forward"
                                  size={16}
                                  color={colors.brand}
                                />
                              ) : null}
                            </>
                          );
                          if (onPressCitation && navTarget) {
                            return (
                              <Pressable
                                key={`${cit.id}-${i}`}
                                testID={`assistant-citation-${i}`}
                                accessibilityRole="button"
                                accessibilityLabel={
                                  navTarget.kind === "matter"
                                    ? `Open cited matter: ${cit.label}`
                                    : `Open cited authority: ${cit.label}`
                                }
                                onPress={onPressCitation}
                                style={({ pressed }) => ({
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: 8,
                                  minHeight: target,
                                  backgroundColor: pressed
                                    ? colors.surfaceMuted
                                    : colors.background,
                                  borderRadius: radii.sm,
                                  borderWidth: 1,
                                  borderColor: colors.lineSubtle,
                                  padding: 9,
                                })}
                              >
                                {citationContent}
                              </Pressable>
                            );
                          }
                          return (
                            <View
                              key={`${cit.id}-${i}`}
                              style={{
                                backgroundColor: colors.background,
                                borderRadius: radii.sm,
                                padding: 9,
                                gap: 2,
                              }}
                            >
                              {citationContent}
                            </View>
                          );
                        })}
                      </View>
                    ) : null}

                    {!isUser &&
                    !hiddenByPermission &&
                    activeSession.status === "active"
                      ? (() => {
                          const cleanSuggestions = filterAssistantSuggestions(
                            turn.suggested_searches,
                          );
                          if (cleanSuggestions.length === 0) return null;
                          return (
                            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 4 }}>
                              {cleanSuggestions.slice(0, 3).map((sug) => (
                                <ActionChip
                                  key={sug}
                                  label={sug}
                                  variant="outline"
                                  onPress={() => setQuestion(sug)}
                                  disabled={sending}
                                />
                              ))}
                            </View>
                          );
                        })()
                      : null}
                  </View>
                );
              })}

              {optimisticPrompt ? (
                <>
                  <View
                    style={{
                      alignSelf: "flex-end",
                      maxWidth: "86%",
                      backgroundColor: colors.sidebar,
                      borderRadius: radii.lg,
                      padding: 14,
                      gap: 6,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.sidebarMuted,
                        fontFamily: fonts.sansSemiBold,
                        fontSize: 12,
                      }}
                    >
                      You
                    </Text>
                    <Text style={{ color: colors.surface, fontFamily: fonts.sans, fontSize: 15, lineHeight: 22 }}>
                      {optimisticPrompt}
                    </Text>
                  </View>
                  <SurfaceCard accentColor={colors.brand}>
                    <Text style={styles.sectionLabel}>Workspace Assistant</Text>
                    <Text style={styles.muted}>Searching permitted workspace records…</Text>
                  </SurfaceCard>
                </>
              ) : null}
            </>
          )}
        </ScrollView>

        {activeSession.status === "active" ? (
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopWidth: 1,
              borderTopColor: colors.line,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingHorizontal: 14,
                paddingTop: 8,
                paddingBottom: 4,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{
                    color: colors.ink,
                    fontFamily: fonts.sansMedium,
                    fontSize: 13,
                    lineHeight: 18,
                  }}
                >
                  Include public case law & statutes
                </Text>
                <Text style={[styles.label, { fontSize: 12 }]}>
                  Search public authorities alongside your scoped workspace records
                </Text>
              </View>
              <Switch
                testID="assistant-include-public-law-switch"
                accessibilityLabel="Include public case law and statutes"
                accessibilityState={{ checked: includePublicLaw }}
                value={includePublicLaw}
                onValueChange={setIncludePublicLaw}
                trackColor={{ false: colors.rule, true: colors.brand }}
                thumbColor={colors.surface}
              />
            </View>
            {sessionAttachments.length > 0 ? (
              <View
                testID="assistant-attachments-strip"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 6,
                  paddingHorizontal: 14,
                  paddingTop: 6,
                }}
              >
                {sessionAttachments.map((att) => (
                  <View
                    key={att.id}
                    testID={`assistant-attachment-chip-${att.id}`}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      backgroundColor: colors.tonal,
                      borderWidth: 1,
                      borderColor: colors.line,
                      borderRadius: radii.pill,
                      paddingLeft: 10,
                      paddingRight: 6,
                      paddingVertical: 4,
                      maxWidth: "100%",
                    }}
                  >
                    <ChamberIcon name="document-attach-outline" size={14} color={colors.brand} />
                    <Text
                      numberOfLines={1}
                      style={{
                        color: colors.ink,
                        fontFamily: fonts.sansMedium,
                        fontSize: 12,
                        maxWidth: 180,
                      }}
                    >
                      {att.filename}
                      {att.page_count > 0 ? ` · ${att.page_count}p` : ""}
                    </Text>
                    <Pressable
                      testID={`assistant-attachment-remove-${att.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove attachment ${att.filename}`}
                      disabled={deletingAttachmentId === att.id || sending}
                      onPress={() => void handleDeleteAttachment(att.id)}
                      style={{
                        padding: 4,
                        opacity: deletingAttachmentId === att.id ? 0.5 : 1,
                      }}
                    >
                      <ChamberIcon name="close-circle" size={16} color={colors.muted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            <View
              style={{
                paddingHorizontal: 14,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "flex-end",
                gap: 8,
              }}
            >
              <Pressable
                testID="assistant-attach-file-btn"
                accessibilityRole="button"
                accessibilityLabel="Attach file"
                disabled={uploadingAttachment || sending}
                onPress={() => void handleAttachFile()}
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  borderRadius: radii.md,
                  borderWidth: 1,
                  borderColor: colors.rule,
                  backgroundColor: pressed ? colors.surfaceMuted : colors.paper,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: uploadingAttachment || sending ? 0.45 : 1,
                })}
              >
                <ChamberIcon
                  name={uploadingAttachment ? "hourglass-outline" : "attach-outline"}
                  size={20}
                  color={colors.brand}
                />
              </Pressable>
              <TextInput
                testID="assistant-question-input"
                accessibilityLabel="Ask Workspace"
                value={question}
                onChangeText={setQuestion}
                placeholder="Ask a grounded question..."
                placeholderTextColor={colors.muted}
                multiline
                maxLength={2000}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: target,
                  maxHeight: 120,
                  backgroundColor: colors.paper,
                  borderWidth: 1,
                  borderColor: colors.rule,
                  borderRadius: radii.md,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  color: colors.ink,
                  fontFamily: fonts.sans,
                  fontSize: 15,
                }}
              />
              {sending ? (
                <Pressable
                  testID="assistant-cancel"
                  accessibilityRole="button"
                  accessibilityLabel="Cancel waiting for response"
                  onPress={cancelAsk}
                  style={({ pressed }) => ({
                    minWidth: target,
                    minHeight: target,
                    borderRadius: radii.md,
                    backgroundColor: colors.danger,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: pressed ? 0.78 : 1,
                  })}
                >
                  <ChamberIcon name="close-circle-outline" size={18} color={colors.surface} />
                </Pressable>
              ) : (
                <Pressable
                  testID="assistant-send"
                  accessibilityRole="button"
                  accessibilityLabel="Send question"
                  disabled={question.trim().length < 2}
                  onPress={() => void handleAsk()}
                  style={({ pressed }) => ({
                    minWidth: target,
                    minHeight: target,
                    borderRadius: radii.md,
                    backgroundColor: colors.brand,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: question.trim().length < 2 ? 0.45 : pressed ? 0.78 : 1,
                  })}
                >
                  <ChamberIcon name="send" size={18} color={colors.surface} />
                </Pressable>
              )}
            </View>
          </View>
        ) : null}

        <SheetModal
          testID="assistant-manage-scope-sheet"
          visible={manageScopeOpen}
          title="Manage conversation scope"
          subtitle="Narrow this conversation to specific matters, clients, or IP dockets, or return to the whole workspace."
          closeDisabled={savingScope}
          onClose={() => {
            if (!savingScope) {
              setManageScopeOpen(false);
              setScopeEditError(null);
            }
          }}
        >
          <View style={{ gap: 6 }}>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text style={styles.fieldLabel}>Active scopes ({editScopes.length})</Text>
              <ActionChip
                testID="assistant-manage-scope-whole-workspace"
                label="Whole workspace"
                icon="globe-outline"
                variant={
                  editScopes.length === 1 && editScopes[0].scope_type === "tenant"
                    ? "selected"
                    : "outline"
                }
                onPress={() => setEditScopes([defaultTenantScope])}
              />
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {editScopes.map((sc) => (
                <ActionChip
                  key={`${sc.scope_type}:${sc.scope_id}`}
                  testID={`assistant-edit-scope-${sc.scope_type}-${sc.scope_id}`}
                  label={sc.label}
                  icon="close-circle-outline"
                  variant="selected"
                  onPress={() =>
                    setEditScopes((prev) =>
                      removeAssistantScope(prev, sc, defaultTenantScope),
                    )
                  }
                />
              ))}
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Pin a matter, client, IP docket, or document</Text>
            <SearchBar
              testID="assistant-manage-scope-search-input"
              submitTestID="assistant-manage-scope-search-submit"
              value={editScopeQuery}
              onChangeText={setEditScopeQuery}
              onSubmit={() => void searchEditScopes()}
              onClear={() => {
                setEditScopeQuery("");
                setEditScopeResults([]);
              }}
              placeholder="Search records to pin..."
            />
            {editScopeResults.map((opt) => (
              <Pressable
                key={`${opt.scope_type}:${opt.scope_id}`}
                testID={`assistant-manage-scope-option-${opt.scope_type}-${opt.scope_id}`}
                onPress={() =>
                  setEditScopes((prev) =>
                    addAssistantScope(prev, {
                      scope_type: opt.scope_type,
                      scope_id: opt.scope_id,
                      label: opt.label,
                    }),
                  )
                }
                style={{
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderRadius: radii.md,
                  padding: 11,
                  gap: 2,
                }}
              >
                <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14 }}>
                  {opt.label}
                </Text>
                <Text style={styles.label}>
                  {[formatEnumLabel(opt.scope_type), opt.secondary_text].filter(Boolean).join(" · ")}
                </Text>
              </Pressable>
            ))}
          </View>

          {scopeEditError ? <InlineBanner tone="danger" message={scopeEditError} /> : null}

          <ActionChip
            testID="assistant-manage-scope-save"
            label={savingScope ? "Updating scope..." : "Apply scope"}
            icon="checkmark-circle-outline"
            variant="primary"
            fullWidth
            disabled={savingScope}
            onPress={() => void handleSaveScopes()}
          />
        </SheetModal>

        <ConfirmSheet
          testID="assistant-archive-confirm"
          visible={confirmArchive}
          title="Archive this conversation?"
          message="Archived conversations remain readable for audit history, but new questions cannot be posted to them."
          confirmLabel="Archive conversation"
          busy={archiving}
          error={archiveError}
          onCancel={() => {
            if (!archiving) {
              setConfirmArchive(false);
              setArchiveError(null);
            }
          }}
          onConfirm={async () => {
            if (archiving || sending || !activeSession) return;
            const epoch = sessionEpochRef.current;
            const targetSessionId = activeSession.id;
            const targetSessionVersion = activeSession.version;
            setArchiving(true);
            setArchiveError(null);
            try {
              const archived = await repo.archiveAssistantSession(
                targetSessionId,
                targetSessionVersion,
              );
              if (sessionEpochRef.current !== epoch) return;
              setActiveSession(archived);
              setConfirmArchive(false);
              setArchiveError(null);
              toast.show("Conversation archived.", "success");
              sessions.reload();
            } catch (err) {
              if (sessionEpochRef.current !== epoch) return;
              setArchiveError(mutationFailureMessage(err));
            } finally {
              if (sessionEpochRef.current === epoch) {
                setArchiving(false);
              }
            }
          }}
        />
      </KeyboardAvoidingView>
    );
  }

  const primarySessions =
    sessions.resource.state === "ready" ? sessions.resource.data.items : [];
  const allSessions: AssistantSessionSummary[] = [];
  {
    const seen = new Set<string>();
    for (const s of [...primarySessions, ...extraSessions]) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        allSessions.push(s);
      }
    }
  }
  const filteredSessions = allSessions.filter((s) => {
    const q = sessionSearch.trim().toLowerCase();
    return !q || s.title.toLowerCase().includes(q);
  });

  const loadMoreSessions = async () => {
    if (!sessionsCursor || loadingMoreSessions || loadingMoreSessionsRef.current) return;
    const epoch = sessionsEpochRef.current;
    const filterAtCall = statusFilter;
    const cursorAtCall = sessionsCursor;
    const primaryIds = new Set(primarySessions.map((s) => s.id));
    loadMoreSessionsAbortRef.current?.abort();
    const ctrl = new AbortController();
    loadMoreSessionsAbortRef.current = ctrl;
    loadingMoreSessionsRef.current = true;
    setLoadingMoreSessions(true);
    try {
      const page = await repo.listAssistantSessions(
        filterAtCall,
        cursorAtCall,
        ctrl.signal,
      );
      if (
        sessionsEpochRef.current !== epoch ||
        filterAtCall !== statusFilter ||
        ctrl.signal.aborted
      ) {
        return;
      }
      setExtraSessions((prev) => {
        const seen = new Set(primaryIds);
        for (const item of prev) seen.add(item.id);
        const fresh = page.items.filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
        return fresh.length ? [...prev, ...fresh] : prev;
      });
      setSessionsCursor(page.next_cursor);
    } catch (err) {
      if (sessionsEpochRef.current !== epoch || ctrl.signal.aborted) return;
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      if (sessionsEpochRef.current === epoch) {
        loadingMoreSessionsRef.current = false;
        setLoadingMoreSessions(false);
        if (loadMoreSessionsAbortRef.current === ctrl) {
          loadMoreSessionsAbortRef.current = null;
        }
      }
    }
  };

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={sessions.resource.state === "loading"}
          onRefresh={sessions.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-assistant"
        eyebrow="Workspace Intelligence"
        title="Ask"
        subtitle="Grounded conversations scoped to your workspace, matters, clients, or IP records."
        action={
          canUseAssistant ? (
            <ActionChip
              testID="assistant-new-session"
              label="New chat"
              icon="add"
              variant="primary"
              onPress={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
            />
          ) : undefined
        }
      />

      <SearchBar
        value={sessionSearch}
        onChangeText={setSessionSearch}
        onClear={() => setSessionSearch("")}
        placeholder="Filter conversations by title..."
      />

      <FilterChipRow
        value={statusFilter}
        onChange={setStatusFilter}
        options={[
          { value: "active", label: "Active sessions" },
          { value: "archived", label: "Archived" },
        ]}
      />

      {turnsError ? (
        <InlineBanner
          testID="assistant-deeplink-error"
          tone="danger"
          message={turnsError}
          actionLabel={initialSessionId ? "Retry" : undefined}
          onAction={
            initialSessionId
              ? () => {
                  openedInitialSession.current = null;
                  setInitialRetryNonce((n) => n + 1);
                }
              : undefined
          }
        />
      ) : null}

      {sessions.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : sessions.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          title={sessions.resource.error.title}
          message={sessions.resource.error.message}
          actionLabel="Retry"
          onAction={sessions.reload}
        />
      ) : filteredSessions.length === 0 ? (
        <Empty
          icon="chatbubbles-outline"
          title="No conversations yet"
          message="Start a new Ask Workspace conversation to query your matters, obligations, or uploaded documents with verified citations."
          action={
            canUseAssistant ? (
              <ActionChip
                label="Start conversation"
                icon="add"
                variant="primary"
                onPress={() => setCreateOpen(true)}
              />
            ) : undefined
          }
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title={statusFilter === "active" ? "Active conversations" : "Archived conversations"}
            count={filteredSessions.length}
            icon="chatbubbles-outline"
          />
          {filteredSessions.map((session) => (
            <SurfaceCard
              key={session.id}
              accentColor={session.status === "active" ? colors.brand : colors.muted}
              onPress={() => void openSession(session)}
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
                  {session.title}
                </Text>
                <StatusMarker status={session.status} />
              </View>
              <Text style={styles.mono}>
                Updated {formatShortDate(session.updated_at)}
              </Text>
            </SurfaceCard>
          ))}
          {sessionsCursor ? (
            <ActionChip
              testID="assistant-load-more-sessions"
              label={loadingMoreSessions ? "Loading..." : "Load more conversations"}
              variant="outline"
              fullWidth
              disabled={loadingMoreSessions}
              onPress={() => void loadMoreSessions()}
            />
          ) : null}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="New Ask Workspace chat"
        subtitle="Choose a title and scope the conversation to your workspace or specific records."
        closeDisabled={creating}
        onClose={() => {
          if (!creating) setCreateOpen(false);
        }}
      >
        <FocusedInput
          label="Conversation title"
          value={newTitle}
          onChangeText={setNewTitle}
          placeholder="e.g., Upcoming High Court hearing prep"
        />

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Pinned scopes ({selectedScopes.length})</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {selectedScopes.map((sc) => (
              <ActionChip
                key={`${sc.scope_type}:${sc.scope_id}`}
                testID={`assistant-selected-scope-${sc.scope_type}-${sc.scope_id}`}
                label={sc.label}
                icon="close-circle-outline"
                variant="selected"
                onPress={() =>
                  setSelectedScopes((prev) =>
                    removeAssistantScope(prev, sc, defaultTenantScope),
                  )
                }
              />
            ))}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Add a matter, client, IP record, or document</Text>
          <SearchBar
            testID="assistant-scope-search-input"
            submitTestID="assistant-scope-search-submit"
            value={scopeQuery}
            onChangeText={setScopeQuery}
            onSubmit={() => void searchScopes()}
            onClear={() => {
              setScopeQuery("");
              setScopeResults([]);
            }}
            placeholder="Search records to pin..."
          />
          {scopeResults.map((opt) => (
            <Pressable
              key={`${opt.scope_type}:${opt.scope_id}`}
              testID={`assistant-scope-option-${opt.scope_type}-${opt.scope_id}`}
              onPress={() => {
                setSelectedScopes((prev) =>
                  addAssistantScope(prev, {
                    scope_type: opt.scope_type,
                    scope_id: opt.scope_id,
                    label: opt.label,
                  }),
                );
              }}
              style={{
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: radii.md,
                padding: 11,
                gap: 2,
              }}
            >
              <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 14 }}>
                {opt.label}
              </Text>
              <Text style={styles.label}>
                {[formatEnumLabel(opt.scope_type), opt.secondary_text].filter(Boolean).join(" · ")}
              </Text>
            </Pressable>
          ))}
        </View>

        {createError ? <InlineBanner tone="danger" message={createError} /> : null}

        <ActionChip
          label={creating ? "Creating..." : "Create conversation"}
          icon="chatbubbles-outline"
          variant="primary"
          fullWidth
          disabled={creating}
          onPress={() => void handleCreate()}
        />
      </SheetModal>
    </ScrollView>
  );
}
