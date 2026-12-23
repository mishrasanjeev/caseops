"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bookmark,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Eye,
  FilePlus,
  Gavel,
  HelpCircle,
  Loader2,
  Pencil,
  PlayCircle,
  RefreshCw,
  ScrollText,
  Send,
  Video,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { HearingPackDialog } from "@/components/app/HearingPackDialog";
import { HearingVcLinkBadge } from "@/components/matters/HearingVcLinkBadge";
import { MockHearingReadinessPanel } from "@/components/matters/MockHearingReadinessPanel";
import { OrderBadges } from "@/components/matters/OrderBadges";
import { ScheduleHearingDialog } from "@/components/matters/ScheduleHearingDialog";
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
  DialogTrigger,
} from "@/components/ui/Dialog";
import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/Skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  analyzeAffidavitIntelligence,
  completeMockHearing,
  fetchCalendarSyncStatus,
  fetchMatterCompliance,
  fetchHearingCoach,
  fetchMockHearingReadiness,
  fetchMockHearings,
  fetchNextHearingHistory,
  fetchProceedingIntelligence,
  generateHearingCoach,
  listMatterReminders,
  type MatterCourtSyncJob,
  type MatterReminderRecord,
  pullMatterCourtSync,
  decideNextHearingSuggestion,
  retryMatterAttachment,
  startMockHearing,
  submitMockHearingResponse,
  syncHearingToOutlook,
  updateMatterComplianceItem,
  updateMatterHearing,
  uploadMatterAttachment,
} from "@/lib/api/endpoints";
import {
  completeMatterHearing,
  createValidatedCourtOrderAndExtract,
  updateMatterHearingDetails,
} from "@/lib/api/matter-workflows";
import type {
  CalendarEventSyncRecord,
  HearingCoachFeedbackItem,
  HearingCoachReportResponse,
  HearingCoachStatusResponse,
  MatterComplianceExtractionRun,
  MatterComplianceListResponse,
  MockHearingListResponse,
  MockHearingQuestion,
  MockHearingReadinessResponse,
  MockHearingSession,
  NextHearingHistoryResponse,
  ProceedingIntelligenceResponse,
  ProceedingOrderIntelligence,
  ProceedingSignal,
} from "@/lib/api/schemas";
import type { WorkspaceCourtOrder, WorkspaceHearing } from "@/lib/api/workspace-types";
import { useCapability } from "@/lib/capabilities";
import {
  formatLegalDate,
  formatLegalDateTime,
  hearingTimeLabel,
  todayLocalDateInput,
} from "@/lib/dates";
import { meaningfulTextError, validCalendarDateError } from "@/lib/field-validation";
import { externalHref, internalAppHref } from "@/lib/safe-href";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import {
  codeLabel,
  CALENDAR_PROVIDER_LABELS,
  CALENDAR_SYNC_STATUS_LABELS,
  HEARING_DATE_HOLD_LABELS,
  HEARING_DATE_REASON_LABELS,
  HEARING_DATE_SOURCE_LABELS,
  NOTIFICATION_CHANNEL_LABELS,
} from "@/lib/display-labels";

/** A hearing's day, followed by its time of day only when one is recorded. */
function hearingWhen(hearing: WorkspaceHearing): string {
  const time = hearingTimeLabel(hearing);
  const day = formatDateTime(hearingDate(hearing));
  return time ? `${day} · ${time}` : day;
}

function formatDateTime(value: string | null | undefined): string {
  return formatLegalDate(value);
}

// Aishwarya 2026-12-03 (US-075): proceeding signals, mock hearing questions
// and coach feedback can cite a document that was later deleted. The matter's
// current document list decides whether "View source" can still open it, so
// no link leads to a document that is gone. Null while the list is loading.
const CurrentDocumentIdsContext = createContext<ReadonlySet<string> | null>(null);

function sourceDocumentRemoved(
  currentDocumentIds: ReadonlySet<string> | null,
  attachmentId: string | null | undefined,
): boolean {
  return Boolean(attachmentId && currentDocumentIds && !currentDocumentIds.has(attachmentId));
}

function RemovedSourceNote() {
  return (
    <span className="mt-2 block text-xs text-[var(--color-mute)]" data-testid="source-document-removed">
      Source document removed
    </span>
  );
}

function hearingTitle(hearing: WorkspaceHearing): string {
  return hearing.purpose ?? hearing.hearing_type ?? "Hearing";
}

function hearingOutcome(hearing: WorkspaceHearing): string | null | undefined {
  return hearing.outcome_note ?? hearing.outcome_notes;
}

function hearingDate(hearing: WorkspaceHearing): string | null | undefined {
  return hearing.hearing_on ?? hearing.scheduled_for ?? hearing.listing_date;
}

function sortOrders(
  orders: WorkspaceCourtOrder[],
  orderSort: "latest" | "oldest",
): WorkspaceCourtOrder[] {
  return [...orders].sort((a, b) => {
    const aDate = a.order_date ?? "";
    const bDate = b.order_date ?? "";
    return orderSort === "latest"
      ? bDate.localeCompare(aDate)
      : aDate.localeCompare(bDate);
  });
}

const ACTIVE_REMINDER_STATUSES = new Set<string>([
  "pending",
  "queued",
  "scheduled",
  "retrying",
]);

export default function MatterHearingsPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const canRunSync = useCapability("court_sync:run");
  const canSyncOutlook = useCapability("calendar:sync");
  const canRunMockHearing = useCapability("hearing_packs:generate");
  const canManageDocuments = useCapability("documents:manage");
  const canManageHearings = useCapability("matters:write");
  const [lastJob, setLastJob] = useState<MatterCourtSyncJob | null>(null);
  // Aishwarya 2026-12-03 sweep: cancelling a hearing asks first; it cannot be restored here.
  const [cancellingHearingId, setCancellingHearingId] = useState<string | null>(null);
  const [editingHearing, setEditingHearing] = useState<WorkspaceHearing | null>(null);
  const [editHearingForm, setEditHearingForm] = useState<{
    hearing_on: string;
    forum_name: string;
    judge_name: string;
    court_number: string;
    item_number: string;
    purpose: string;
    status: "scheduled" | "completed" | "adjourned" | "cancelled";
    outcome_summary: string;
    hearing_mode: "unknown" | "physical" | "virtual" | "hybrid";
    meeting_url: string;
  }>({
    hearing_on: "",
    forum_name: "",
    judge_name: "",
    court_number: "",
    item_number: "",
    purpose: "",
    status: "scheduled",
    outcome_summary: "",
    hearing_mode: "unknown",
    meeting_url: "",
  });
  const [editHearingError, setEditHearingError] = useState<string | null>(null);
  const [focusedHearingId, setFocusedHearingId] = useState<string | null>(null);
  const [orderSort, setOrderSort] = useState<"latest" | "oldest">("latest");
  const [mockResponseDraft, setMockResponseDraft] = useState("");
  const [coachAcknowledged, setCoachAcknowledged] = useState(false);
  const { data } = useMatterWorkspace(matterId);
  const workspaceReady = Boolean(matterId && data);
  const hasSyncableHearings = Boolean(
    data?.hearings.some((hearing) => hearing.status !== "cancelled"),
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncQuery = () => {
      const id = new URLSearchParams(window.location.search).get("hearing");
      setFocusedHearingId(id || null);
    };
    syncQuery();
    window.addEventListener("popstate", syncQuery);
    return () => window.removeEventListener("popstate", syncQuery);
  }, [matterId]);

  useEffect(() => {
    if (!focusedHearingId || !data) return;
    const target = document.getElementById(`hearing-${focusedHearingId}`);
    if (!target) return;
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  }, [focusedHearingId, data]);
  const currentDocumentIds = useMemo(
    () => (data?.attachments ? new Set(data.attachments.map((row) => row.id)) : null),
    [data?.attachments],
  );
  // Honor the 2-in-flight Cloud Run read budget on mount: wait for the shared
  // matter workspace before sequencing secondary panels in pairs (provenance +
  // compliance -> mock hearings + readiness -> reminders + outlook status ->
  // proceeding intelligence + hearing coach).
  const nextHearingHistoryQuery = useQuery({
    queryKey: ["matters", matterId, "next-hearing-history"],
    queryFn: () => fetchNextHearingHistory(matterId),
    enabled: workspaceReady,
  });
  const complianceQuery = useQuery({
    queryKey: ["matters", matterId, "compliance"],
    queryFn: () => fetchMatterCompliance(matterId),
    enabled: workspaceReady,
  });
  const stage1Ready =
    workspaceReady && nextHearingHistoryQuery.isFetched && complianceQuery.isFetched;
  const mockHearingQuery = useQuery({
    queryKey: ["matters", matterId, "mock-hearings"],
    queryFn: () => fetchMockHearings({ matterId }),
    enabled: stage1Ready,
  });
  // Nov 27 row 7: Start session is enabled only when the server says the
  // start path's prerequisites hold; the panel offers the next action.
  const mockReadinessQuery = useQuery({
    queryKey: ["matters", matterId, "mock-hearing-readiness"],
    queryFn: () => fetchMockHearingReadiness({ matterId }),
    enabled: stage1Ready,
  });
  const stage2Ready =
    stage1Ready && mockHearingQuery.isFetched && mockReadinessQuery.isFetched;
  // Strict Ledger #5 (BUG-013 in-app visibility, 2026-04-22):
  // per-matter reminder rows. Poll every 30s only while at least one
  // reminder is still in flight (queued/pending/scheduled/retrying) so
  // completed or empty matters never poll forever.
  const remindersQuery = useQuery({
    queryKey: ["matters", matterId, "reminders"],
    queryFn: () => listMatterReminders(matterId),
    refetchInterval: (query) => {
      const reminders = query.state.data?.reminders;
      if (!reminders || reminders.length === 0) return false;
      return reminders.some((reminder) => ACTIVE_REMINDER_STATUSES.has(reminder.status))
        ? 30_000
        : false;
    },
    enabled: stage2Ready,
  });
  const outlookSyncEnabled = stage2Ready && canSyncOutlook && hasSyncableHearings;
  const outlookStatusQuery = useQuery({
    queryKey: ["calendar", "sync-status"],
    queryFn: fetchCalendarSyncStatus,
    enabled: outlookSyncEnabled,
  });
  const stage3Ready =
    stage2Ready &&
    remindersQuery.isFetched &&
    (!outlookSyncEnabled || outlookStatusQuery.isFetched);
  const proceedingQuery = useQuery({
    queryKey: ["matters", matterId, "proceeding-intelligence"],
    queryFn: () => fetchProceedingIntelligence({ matterId }),
    enabled: stage3Ready,
  });
  const hearingCoachQuery = useQuery({
    queryKey: ["matters", matterId, "hearing-coach"],
    queryFn: () => fetchHearingCoach({ matterId }),
    enabled: stage3Ready,
  });
  // A sync record names its connection, and the connection names the
  // calendar. Each record is shown under its own calendar: a Google record
  // used to appear under the Outlook button because records were keyed by
  // hearing alone.
  const calendarConnections = outlookStatusQuery.data?.connections ?? [];
  const providerByConnection = new Map(
    calendarConnections.map((connection) => [connection.id, connection.provider]),
  );
  const outlookSyncsByHearing = new Map<string, CalendarEventSyncRecord>();
  const otherSyncsByHearing = new Map<string, OtherCalendarSync[]>();
  for (const sync of outlookStatusQuery.data?.syncs ?? []) {
    if (sync.source_type !== "matter_hearing") continue;
    const provider = providerByConnection.get(sync.calendar_connection_id) ?? "";
    if (provider === "outlook") {
      const known = outlookSyncsByHearing.get(sync.source_id);
      if (!known || sync.updated_at > known.updated_at) {
        outlookSyncsByHearing.set(sync.source_id, sync);
      }
      continue;
    }
    const others = otherSyncsByHearing.get(sync.source_id) ?? [];
    const index = others.findIndex((other) => other.provider === provider);
    if (index === -1) {
      others.push({ provider, sync });
    } else if (sync.updated_at > others[index].sync.updated_at) {
      others[index] = { provider, sync };
    }
    otherSyncsByHearing.set(sync.source_id, others);
  }
  // BUG-044 (Hari 2026-05-11): pre-emptively detect "no Outlook
  // connection at all" so we render a Connect-Outlook link instead of
  // a Sync button that we know will 409. Disable the action, not just
  // the error (per feedback_root_cause_patterns_2026_04_22 rule #5).
  // The same test the Calendar page and the sync endpoint use: a revoked or
  // failed connection cannot sync, so it must not offer the Sync button.
  const hasOutlookConnection = calendarConnections.some(
    (connection) => connection.provider === "outlook" && connection.status === "connected",
  );
  const remindersByHearing = new Map<string, MatterReminderRecord[]>();
  for (const r of remindersQuery.data?.reminders ?? []) {
    const list = remindersByHearing.get(r.hearing_id) ?? [];
    list.push(r);
    remindersByHearing.set(r.hearing_id, list);
  }

  const syncMutation = useMutation({
    mutationFn: () => pullMatterCourtSync({ matterId }),
    onSuccess: async (job) => {
      setLastJob(job);
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "workspace"],
      });
      toast.success(
        job.status === "completed"
          ? `Sync complete — ${job.imported_cause_list_entries} cause-list + ${job.imported_court_orders} order(s) imported.`
          : "Court sync queued — refresh to see imports.",
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not run court sync."));
    },
  });
  const outlookSyncMutation = useMutation({
    mutationFn: syncHearingToOutlook,
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
      if (result.sync.sync_status === "failed") {
        toast.error(result.sync.last_error ?? "Outlook sync failed.");
      } else {
        toast.success("Hearing synced to Outlook.");
      }
    },
    onError: (err) => {
      // BUG-044 (Hari 2026-05-11): the backend returns 409 with
      // detail "Outlook calendar is not connected." when the user has
      // no Outlook connection. The raw toast tells them what's wrong
      // but not what to do (memory: feedback_error_copy_principle).
      // Catch the 409 and render an actionable toast that takes the
      // user straight to /app/calendar to connect.
      if (isApiErrorShape(err) && err.status === 409) {
        toast.error("Outlook calendar isn't connected yet.", {
          description: "Connect Outlook from the Calendar page, then retry the sync.",
          action: {
            label: "Connect Outlook",
            onClick: () => {
              window.location.assign("/app/calendar");
            },
          },
        });
        return;
      }
      toast.error(apiErrorMessage(err, "Could not sync hearing to Outlook."));
    },
  });
  const upsertMockSession = (session: MockHearingSession) => {
    queryClient.setQueryData<MockHearingListResponse>(
      ["matters", matterId, "mock-hearings"],
      (current) => {
        const existing = current?.sessions ?? [];
        return {
          matter_id: matterId,
          generated_at: new Date().toISOString(),
          disclaimer: session.disclaimer,
          sessions: [session, ...existing.filter((item) => item.id !== session.id)],
          latest_session: session,
        };
      },
    );
  };
  const startMockMutation = useMutation({
    mutationFn: () => startMockHearing({ matterId }),
    onSuccess: (session) => {
      upsertMockSession(session);
      setMockResponseDraft("");
      toast.success("Mock hearing session started.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not start mock hearing."));
      // The prerequisites changed under us (another user, disposal): re-read.
      void mockReadinessQuery.refetch();
    },
  });
  const runAffidavitMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      analyzeAffidavitIntelligence({ matterId, attachmentId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "mock-hearing-readiness"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "affidavit-intelligence"],
        }),
      ]);
      toast.success("Affidavit intelligence completed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not run affidavit intelligence."));
      void mockReadinessQuery.refetch();
    },
  });
  const submitMockResponseMutation = useMutation({
    mutationFn: ({
      sessionId,
      questionId,
      responseText,
      elapsedSeconds,
    }: {
      sessionId: string;
      questionId: string | null;
      responseText: string;
      elapsedSeconds?: number | null;
    }) =>
      submitMockHearingResponse({
        matterId,
        sessionId,
        questionId,
        responseText,
        elapsedSeconds: elapsedSeconds ?? null,
      }),
    onSuccess: (session) => {
      upsertMockSession(session);
      setMockResponseDraft("");
      void queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "hearing-coach"],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not record response."));
    },
  });
  const completeMockMutation = useMutation({
    mutationFn: (sessionId: string) => completeMockHearing({ matterId, sessionId }),
    onSuccess: (session) => {
      upsertMockSession(session);
      toast.success("Mock hearing session completed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not complete mock hearing."));
    },
  });
  const generateCoachMutation = useMutation({
    mutationFn: (sessionId: string) =>
      generateHearingCoach({
        matterId,
        sessionId,
        acknowledged: coachAcknowledged,
      }),
    onSuccess: () => {
      toast.success("Hearing coach report generated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not generate hearing coach report."));
    },
  });
  const complianceMutation = useMutation({
    mutationFn: ({
      itemId,
      action,
    }: {
      itemId: string;
      action: "confirm" | "reject" | "waive" | "complete";
    }) => updateMatterComplianceItem({ matterId, itemId, action }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["matters", matterId, "compliance"] }),
        queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] }),
        queryClient.invalidateQueries({ queryKey: ["matters", matterId, "proceeding-intelligence"] }),
        queryClient.invalidateQueries({ queryKey: ["matters", matterId, "litigation-intelligence-review"] }),
      ]);
      toast.success("Compliance item updated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update compliance item."));
    },
  });
  const retryOrderAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      retryMatterAttachment({ matterId, attachmentId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] });
      await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "compliance"] });
      toast.success("Order document processing queued.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not process order document."));
    },
  });
  const nextHearingSuggestionMutation = useMutation({
    mutationFn: ({
      suggestionId,
      action,
    }: {
      suggestionId: string;
      action: "accept" | "reject";
    }) => decideNextHearingSuggestion({ matterId, suggestionId, action }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "next-hearing-history"],
      });
      await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] });
      toast.success("Next hearing suggestion updated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update next hearing suggestion."));
    },
  });
  const invalidateHearingQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] }),
      queryClient.invalidateQueries({ queryKey: ["matters", matterId, "next-hearing-history"] }),
      queryClient.invalidateQueries({ queryKey: ["matters", matterId, "reminders"] }),
      queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] }),
    ]);
  };
  const cancelHearingMutation = useMutation({
    mutationFn: (hearingId: string) =>
      updateMatterHearing({
        matterId,
        hearingId,
        status: "cancelled",
      }),
    onSuccess: async () => {
      await invalidateHearingQueries();
      toast.success("Hearing cancelled. Queued reminders and provider calendar events were removed where connected.");
    },
  });
  const editHearingMutation = useMutation({
    mutationFn: ({
      hearingId,
      form,
    }: {
      hearingId: string;
      form: typeof editHearingForm;
    }) =>
      updateMatterHearingDetails({
        matterId,
        hearingId,
        hearing_on: form.hearing_on,
        forum_name: form.forum_name.trim(),
        judge_name: form.judge_name.trim() || null,
        court_number: form.court_number.trim() || null,
        item_number: form.item_number.trim() || null,
        purpose: form.purpose.trim(),
        status: form.status,
        outcome_summary: form.outcome_summary.trim() || null,
        hearing_mode: form.hearing_mode,
        meeting_url: form.hearing_mode === "physical" ? null : form.meeting_url.trim() || null,
      }),
    onSuccess: async () => {
      setEditingHearing(null);
      setEditHearingError(null);
      await invalidateHearingQueries();
      toast.success("Hearing updated.");
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not update hearing.");
      setEditHearingError(msg);
      toast.error(msg);
    },
  });
  const completeHearingMutation = useMutation({
    mutationFn: (hearingId: string) =>
      completeMatterHearing({ matterId, hearingId }),
    onSuccess: async () => {
      await invalidateHearingQueries();
      toast.success("Hearing marked completed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not mark hearing completed."));
    },
  });

  const openEditHearing = (hearing: WorkspaceHearing) => {
    const today = todayLocalDateInput();
    const day = hearingDate(hearing)?.slice(0, 10) ?? "";
    if (
      hearing.status === "completed" ||
      hearing.status === "cancelled" ||
      Boolean(day && day < today)
    ) {
      return;
    }
    setEditingHearing(hearing);
    setEditHearingError(null);
    const statusValue = (hearing.status ?? "scheduled") as
      | "scheduled"
      | "completed"
      | "adjourned"
      | "cancelled";
    const modeValue =
      hearing.hearing_mode === "physical" ||
      hearing.hearing_mode === "virtual" ||
      hearing.hearing_mode === "hybrid"
        ? hearing.hearing_mode
        : "unknown";
    setEditHearingForm({
      hearing_on: day,
      forum_name: hearing.forum_name ?? "",
      judge_name: hearing.judge_name ?? "",
      court_number: hearing.court_number ?? "",
      item_number: hearing.item_number ?? "",
      purpose: hearing.purpose ?? hearing.hearing_type ?? "",
      status: statusValue,
      outcome_summary: hearingOutcome(hearing) ?? "",
      hearing_mode: modeValue,
      meeting_url: hearing.meeting_url ?? "",
    });
  };

  if (!data) return null;
  const isDisposedMatter = data.matter.status === "disposed";
  const todayIso = todayLocalDateInput();
  const cancelledHearings = data.hearings.filter((hearing) => hearing.status === "cancelled");
  const completedHearings = data.hearings.filter((hearing) => {
    if (hearing.status === "cancelled") return false;
    if (hearing.status === "completed") return true;
    const day = hearingDate(hearing)?.slice(0, 10) ?? "";
    return Boolean(day && day < todayIso);
  });
  const upcomingHearings = data.hearings.filter((hearing) => {
    if (hearing.status === "cancelled" || hearing.status === "completed") return false;
    const day = hearingDate(hearing)?.slice(0, 10) ?? "";
    return !day || day >= todayIso;
  });
  const sortedOrders = sortOrders(data.court_orders, orderSort);
  const cancellingHearing = upcomingHearings.find((hearing) => hearing.id === cancellingHearingId) ?? null;

  // Courts with a live court-sync adapter wired on the backend. Must
  // stay in sync with `court_sync_sources._COURT_NAME_TO_SOURCE`.
  // If the matter's court isn't in this set, POST /court-sync/pull
  // returns 400 with "no live court-sync adapter for …" — we'd rather
  // disable the button with a clear explanation than let the user hit
  // a raw API error (BUG-014 Hari 2026-04-21).
  const SUPPORTED_COURTS = new Set<string>([
    "Supreme Court of India",
    "Delhi High Court",
    "Bombay High Court",
    "Karnataka High Court",
    "Madras High Court",
    "Telangana High Court",
  ]);
  const matterCourt = data.matter.court_name ?? null;
  const hasLiveAdapter =
    matterCourt !== null && SUPPORTED_COURTS.has(matterCourt);
  const syncDisabledReason = isDisposedMatter
    ? "Disposed matters cannot run court sync. Reopen to Intake first."
    : !matterCourt
    ? "Set the matter's court before running sync."
    : !hasLiveAdapter
      ? `Live sync isn't wired for ${matterCourt} yet — supported: Supreme Court of India, Delhi / Bombay / Karnataka / Madras / Telangana High Courts.`
      : null;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* The hearings themselves come first (UX rework Phase 3); court sync,
          tracking, date history and the practice tools follow. */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Upcoming hearings</CardTitle>
            <CardDescription>
              All hearings tracked on this matter — imported by court
              sync, or added here manually.
            </CardDescription>
          </div>
          {!isDisposedMatter ? <ScheduleHearingDialog matterId={matterId} /> : null}
        </CardHeader>
        <CardContent>
          {upcomingHearings.length === 0 ? (
            <EmptyState
              icon={Gavel}
              title="No hearings yet"
              description="Schedule a hearing to unlock the hearing pack workflow — CaseOps drafts a brief from the matter facts for every listed date."
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {upcomingHearings.map((h) => {
                const isFocused = focusedHearingId === h.id;
                const vcHref = externalHref(h.meeting_url);
                const safeVcHref = vcHref && vcHref.startsWith("https://") ? vcHref : null;
                return (
                <li
                  key={h.id}
                  id={`hearing-${h.id}`}
                  tabIndex={isFocused ? -1 : undefined}
                  aria-current={isFocused ? "true" : undefined}
                  data-testid={`upcoming-hearing-${h.id}`}
                  className={
                    isFocused
                      ? "flex items-start justify-between gap-3 rounded-xl border-2 border-[var(--color-brand-500)] bg-white p-4 outline-none scroll-mt-24"
                      : "flex items-start justify-between gap-3 rounded-xl border border-[var(--color-line)] bg-white p-4"
                  }
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--color-ink)]">
                      {hearingTitle(h)}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      Scheduled: {hearingWhen(h)}
                      {h.forum_name ? ` · ${h.forum_name}` : ""}
                      {h.judge_name ? ` · ${h.judge_name}` : ""}
                      {h.hearing_mode && h.hearing_mode !== "unknown"
                        ? ` · ${codeLabel(h.hearing_mode)}`
                        : ""}
                    </div>
                    <HearingVcLinkBadge
                      hearingId={h.id}
                      courtName={h.forum_name || matterCourt}
                      courtroomNumber={data.matter.court_forum_number}
                      hearingDate={h.hearing_on}
                      hearingMeetingUrl={h.meeting_url}
                      hearingMode={h.hearing_mode}
                      canEdit={canManageHearings && !isDisposedMatter}
                    />
                    {hearingOutcome(h) ? (
                      <p className="mt-2 line-clamp-3 text-sm text-[var(--color-ink-2)]">
                        {hearingOutcome(h)}
                      </p>
                    ) : null}
                    <HearingReminderStrip
                      reminders={remindersByHearing.get(h.id) ?? []}
                    />
                    {canSyncOutlook ? (
                      <HearingOutlookSync
                        hearing={h}
                        sync={outlookSyncsByHearing.get(h.id)}
                        otherSyncs={otherSyncsByHearing.get(h.id) ?? []}
                        hasConnection={hasOutlookConnection}
                        isPending={
                          outlookSyncMutation.isPending &&
                          outlookSyncMutation.variables === h.id
                        }
                        onSync={() => outlookSyncMutation.mutate(h.id)}
                      />
                    ) : null}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <HearingPackDialog matterId={matterId} hearingId={h.id} />
                      {canManageHearings && !isDisposedMatter ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openEditHearing(h)}
                            aria-label={`Edit hearing ${hearingTitle(h)}`}
                            data-testid={`hearing-edit-${h.id}`}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                              completeHearingMutation.isPending &&
                              completeHearingMutation.variables === h.id
                            }
                            onClick={() => completeHearingMutation.mutate(h.id)}
                            data-testid={`hearing-complete-${h.id}`}
                          >
                            {completeHearingMutation.isPending &&
                            completeHearingMutation.variables === h.id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Completing…
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Mark completed
                              </>
                            )}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                              cancelHearingMutation.isPending &&
                              cancelHearingMutation.variables === h.id
                            }
                            onClick={() => setCancellingHearingId(h.id)}
                            data-testid={`hearing-cancel-${h.id}`}
                          >
                            {cancelHearingMutation.isPending &&
                            cancelHearingMutation.variables === h.id ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Cancelling
                              </>
                            ) : (
                              <>
                                <XCircle className="h-4 w-4" aria-hidden /> Cancel hearing
                              </>
                            )}
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <StatusBadge status={h.status ?? "pending"} />
                </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Completed hearings</CardTitle>
          <CardDescription>Closed listings and recorded outcomes.</CardDescription>
        </CardHeader>
        <CardContent>
          {completedHearings.length === 0 ? (
            <p className="text-sm text-[var(--color-mute)]">
              No completed hearings yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {completedHearings.map((h) => {
                const isFocused = focusedHearingId === h.id;
                return (
                <li
                  key={h.id}
                  id={`hearing-${h.id}`}
                  tabIndex={isFocused ? -1 : undefined}
                  aria-current={isFocused ? "true" : undefined}
                  data-testid={`completed-hearing-${h.id}`}
                  className={
                    isFocused
                      ? "flex items-start justify-between gap-3 rounded-xl border-2 border-[var(--color-brand-500)] bg-[var(--color-bg)] p-4 outline-none scroll-mt-24"
                      : "flex items-start justify-between gap-3 rounded-xl border border-[var(--color-line)] bg-[var(--color-bg)] p-4"
                  }
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--color-ink)]">
                      {hearingTitle(h)}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      Heard: {hearingWhen(h)}
                      {h.forum_name ? ` · ${h.forum_name}` : ""}
                      {h.judge_name ? ` · ${h.judge_name}` : ""}
                    </div>
                    {hearingOutcome(h) ? (
                      <p className="mt-2 line-clamp-3 text-sm text-[var(--color-ink-2)]">
                        {hearingOutcome(h)}
                      </p>
                    ) : null}
                    {canSyncOutlook ? (
                      <HearingOutlookSync
                        hearing={h}
                        sync={outlookSyncsByHearing.get(h.id)}
                        otherSyncs={otherSyncsByHearing.get(h.id) ?? []}
                        hasConnection={hasOutlookConnection}
                        isPending={
                          outlookSyncMutation.isPending &&
                          outlookSyncMutation.variables === h.id
                        }
                        onSync={() => outlookSyncMutation.mutate(h.id)}
                      />
                    ) : null}
                  </div>
                  <StatusBadge status="completed" />
                </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {canRunSync ? (
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>Court sync</CardTitle>
              <CardDescription>
                {syncDisabledReason ??
                  "Pull the latest cause-list entries and orders from the court portal for this matter."}
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={syncMutation.isPending || syncDisabledReason !== null}
              onClick={() => syncMutation.mutate()}
              title={syncDisabledReason ?? undefined}
              data-testid="matter-court-sync-run"
            >
              {syncMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Running…
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" aria-hidden /> Run sync
                </>
              )}
            </Button>
          </CardHeader>
          {lastJob ? (
            <CardContent>
              <dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
                <div>
                  <dt className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    Status
                  </dt>
                  <dd className="mt-1">
                    <StatusBadge status={lastJob.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    Started
                  </dt>
                  <dd className="mt-1 text-[var(--color-ink-2)]">
                    {lastJob.started_at
                      ? formatLegalDateTime(lastJob.started_at)
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    Cause-list imports
                  </dt>
                  <dd className="mt-1 text-[var(--color-ink-2)]">
                    {lastJob.imported_cause_list_entries}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    Orders imported
                  </dt>
                  <dd className="mt-1 text-[var(--color-ink-2)]">
                    {lastJob.imported_court_orders}
                  </dd>
                </div>
              </dl>
              {lastJob.error_message ? (
                <p className="mt-3 text-xs text-[var(--color-danger-500,#c53030)]">
                  {lastJob.error_message}
                </p>
              ) : null}
            </CardContent>
          ) : null}
        </Card>
      ) : null}

      {!isDisposedMatter ? (
      <Card className="lg:col-span-2" data-testid="matter-case-tracking-panel">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Track this court case</CardTitle>
            <CardDescription>
              Search by CNR or case number and bookmark updates for in-app notifications.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            href={`/app/case-tracking?matterId=${encodeURIComponent(matterId)}`}
          >
            <Bookmark className="h-4 w-4" aria-hidden />
            Track case
          </Button>
        </CardHeader>
      </Card>
      ) : null}

      <NextHearingProvenanceSection
        matterId={matterId}
        orders={data.court_orders}
        response={nextHearingHistoryQuery.data}
        isLoading={nextHearingHistoryQuery.isPending}
        isError={nextHearingHistoryQuery.isError}
        error={nextHearingHistoryQuery.error}
        isSuccess={nextHearingHistoryQuery.isSuccess}
        onRetry={() => nextHearingHistoryQuery.refetch()}
        onDecide={(suggestionId, action) =>
          nextHearingSuggestionMutation.mutate({ suggestionId, action })
        }
        isPending={nextHearingSuggestionMutation.isPending || isDisposedMatter}
      />

      <ComplianceReviewSection
        response={complianceQuery.data}
        isLoading={complianceQuery.isPending}
        isError={complianceQuery.isError}
        error={complianceQuery.error}
        isSuccess={complianceQuery.isSuccess}
        onRetry={() => complianceQuery.refetch()}
        onAction={(itemId, action) => complianceMutation.mutate({ itemId, action })}
        isPending={complianceMutation.isPending}
        canRetryAttachmentProcessing={canManageDocuments && !isDisposedMatter}
        retryingAttachmentId={
          retryOrderAttachmentMutation.variables ?? null
        }
        onRetryAttachment={(attachmentId) =>
          retryOrderAttachmentMutation.mutate(attachmentId)
        }
      />

      {editingHearing ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setEditingHearing(null);
              setEditHearingError(null);
            }
          }}
        >
          <DialogContent className="max-w-md" data-testid="edit-hearing-dialog">
            <DialogHeader>
              <DialogTitle>Edit hearing details</DialogTitle>
              <DialogDescription>
                Update the listing date, forum, judge, purpose, status, or outcome summary.
              </DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const dateErr = validCalendarDateError(editHearingForm.hearing_on, "Hearing date", {
                  required: true,
                });
                if (dateErr) {
                  setEditHearingError(dateErr);
                  return;
                }
                const forumErr = meaningfulTextError(editHearingForm.forum_name, "Forum / bench", {
                  required: true,
                  minLength: 2,
                  maxLength: 255,
                });
                if (forumErr) {
                  setEditHearingError(forumErr);
                  return;
                }
                const purposeErr = meaningfulTextError(editHearingForm.purpose, "Purpose / stage", {
                  required: true,
                  minLength: 2,
                  maxLength: 255,
                });
                if (purposeErr) {
                  setEditHearingError(purposeErr);
                  return;
                }
                if (editHearingForm.judge_name.trim()) {
                  const judgeErr = meaningfulTextError(editHearingForm.judge_name, "Judge name", {
                    required: false,
                    minLength: 2,
                    maxLength: 255,
                  });
                  if (judgeErr) {
                    setEditHearingError(judgeErr);
                    return;
                  }
                }
                if (editHearingForm.outcome_summary.trim()) {
                  const outcomeErr = meaningfulTextError(
                    editHearingForm.outcome_summary,
                    "Outcome summary",
                    { required: false, minLength: 2, maxLength: 4000 },
                  );
                  if (outcomeErr) {
                    setEditHearingError(outcomeErr);
                    return;
                  }
                }
                setEditHearingError(null);
                editHearingMutation.mutate({
                  hearingId: editingHearing.id,
                  form: editHearingForm,
                });
              }}
            >
              <div>
                <Label htmlFor="edit-hearing-date">Hearing date</Label>
                <Input
                  id="edit-hearing-date"
                  type="date"
                  required
                  value={editHearingForm.hearing_on}
                  onChange={(e) =>
                    setEditHearingForm((cur) => ({ ...cur, hearing_on: e.target.value }))
                  }
                  data-testid="edit-hearing-date"
                />
              </div>
              <div>
                <Label htmlFor="edit-hearing-forum">Forum / bench</Label>
                <Input
                  id="edit-hearing-forum"
                  required
                  value={editHearingForm.forum_name}
                  onChange={(e) =>
                    setEditHearingForm((cur) => ({ ...cur, forum_name: e.target.value }))
                  }
                  data-testid="edit-hearing-forum"
                />
              </div>
              <div>
                <Label htmlFor="edit-hearing-purpose">Purpose / stage</Label>
                <Input
                  id="edit-hearing-purpose"
                  required
                  value={editHearingForm.purpose}
                  onChange={(e) =>
                    setEditHearingForm((cur) => ({ ...cur, purpose: e.target.value }))
                  }
                  data-testid="edit-hearing-purpose"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="edit-hearing-judge">Judge name</Label>
                  <Input
                    id="edit-hearing-judge"
                    value={editHearingForm.judge_name}
                    onChange={(e) =>
                      setEditHearingForm((cur) => ({ ...cur, judge_name: e.target.value }))
                    }
                    data-testid="edit-hearing-judge"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-hearing-status">Status</Label>
                  <select
                    id="edit-hearing-status"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={editHearingForm.status}
                    onChange={(e) =>
                      setEditHearingForm((cur) => ({
                        ...cur,
                        status: e.target.value as typeof editHearingForm.status,
                      }))
                    }
                    data-testid="edit-hearing-status"
                  >
                    <option value="scheduled">Scheduled</option>
                    <option value="adjourned">Adjourned</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="edit-hearing-court-number">Court number (optional)</Label>
                  <Input
                    id="edit-hearing-court-number"
                    maxLength={120}
                    placeholder="e.g. Court 08"
                    value={editHearingForm.court_number}
                    onChange={(e) =>
                      setEditHearingForm((cur) => ({ ...cur, court_number: e.target.value }))
                    }
                    data-testid="edit-hearing-court-number"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-hearing-item-number">Item number (optional)</Label>
                  <Input
                    id="edit-hearing-item-number"
                    maxLength={80}
                    placeholder="e.g. 14"
                    value={editHearingForm.item_number}
                    onChange={(e) =>
                      setEditHearingForm((cur) => ({ ...cur, item_number: e.target.value }))
                    }
                    data-testid="edit-hearing-item-number"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="edit-hearing-mode">Hearing mode</Label>
                  <select
                    id="edit-hearing-mode"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={editHearingForm.hearing_mode}
                    onChange={(e) => {
                      const next = e.target.value as typeof editHearingForm.hearing_mode;
                      setEditHearingForm((cur) => ({
                        ...cur,
                        hearing_mode: next,
                        meeting_url: next === "physical" ? "" : cur.meeting_url,
                      }));
                    }}
                    data-testid="edit-hearing-mode"
                  >
                    <option value="unknown">Not specified</option>
                    <option value="physical">Physical (in court)</option>
                    <option value="virtual">Virtual (video conference)</option>
                    <option value="hybrid">Hybrid (physical + VC)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="edit-hearing-vc-url">Video-conferencing link</Label>
                  <Input
                    id="edit-hearing-vc-url"
                    type="url"
                    disabled={editHearingForm.hearing_mode === "physical"}
                    placeholder="https://www.webex.com/..."
                    value={editHearingForm.meeting_url}
                    onChange={(e) =>
                      setEditHearingForm((cur) => ({
                        ...cur,
                        meeting_url: e.target.value,
                        hearing_mode:
                          e.target.value.trim() && cur.hearing_mode === "unknown"
                            ? "virtual"
                            : cur.hearing_mode,
                      }))
                    }
                    data-testid="edit-hearing-vc-url"
                  />
                </div>
              </div>
              {editHearingForm.hearing_mode !== "physical" ? (
                <div className="flex items-center gap-2 text-xs text-[var(--color-mute)]">
                  <Video className="h-3.5 w-3.5 text-[var(--color-brand-600)]" aria-hidden />
                  <button
                    type="button"
                    className="rounded border border-[var(--color-line)] bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-brand-500)]"
                    onClick={() =>
                      setEditHearingForm((cur) => ({
                        ...cur,
                        meeting_url: "https://www.webex.com/",
                        hearing_mode: cur.hearing_mode === "unknown" ? "virtual" : cur.hearing_mode,
                      }))
                    }
                    data-testid="edit-hearing-vc-webex"
                  >
                    Use Cisco Webex link
                  </button>
                </div>
              ) : null}
              <div>
                <Label htmlFor="edit-hearing-outcome">Outcome summary</Label>
                <Textarea
                  id="edit-hearing-outcome"
                  rows={3}
                  value={editHearingForm.outcome_summary}
                  onChange={(e) =>
                    setEditHearingForm((cur) => ({ ...cur, outcome_summary: e.target.value }))
                  }
                  data-testid="edit-hearing-outcome"
                />
              </div>
              {editHearingError ? (
                <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                  {editHearingError}
                </p>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingHearing(null)}
                  disabled={editHearingMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={editHearingMutation.isPending}
                  data-testid="edit-hearing-submit"
                >
                  {editHearingMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                    </>
                  ) : (
                    "Save changes"
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {cancellingHearing ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setCancellingHearingId(null);
          }}
          title={`Cancel the hearing listed for ${formatDateTime(hearingDate(cancellingHearing))}?`}
          description="It moves to Cancelled hearings and cannot be restored here. Its queued reminders are removed, and so are the events CaseOps added to connected Outlook or Google calendars. Record a new hearing if the matter is listed again."
          confirmLabel="Cancel hearing"
          cancelLabel="Keep hearing"
          pendingLabel="Cancelling…"
          onConfirm={() => cancelHearingMutation.mutateAsync(cancellingHearing.id)}
          errorFallback="Could not cancel hearing."
          testId="hearing-cancel-dialog"
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Cancelled hearings</CardTitle>
          <CardDescription>
            Listings removed from active calendars and reminder queues.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {cancelledHearings.length === 0 ? (
            <p className="text-sm text-[var(--color-mute)]">
              No cancelled hearings.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {cancelledHearings.map((h) => (
                <li
                  key={h.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-[var(--color-line)] bg-[var(--color-bg)] p-4"
                  data-testid={`cancelled-hearing-${h.id}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--color-ink)]">
                      {hearingTitle(h)}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      Cancelled listing date: {formatDateTime(hearingDate(h))}
                    </div>
                    {hearingOutcome(h) ? (
                      <p className="mt-2 line-clamp-3 text-sm text-[var(--color-ink-2)]">
                        {hearingOutcome(h)}
                      </p>
                    ) : null}
                  </div>
                  <StatusBadge status={h.status ?? "cancelled"} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cause-list imports</CardTitle>
          <CardDescription>Entries pulled from the court feed.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.cause_list_entries.length === 0 ? (
            <EmptyState
              icon={Calendar}
              title="No cause list yet"
              description={
                canRunSync
                  ? "Click ‘Run sync’ above to pull the latest cause list from the court portal."
                  : "A team member with court-sync access can pull the latest entries from the court portal."
              }
            />
          ) : (
            <CappedList
              items={data.cause_list_entries}
              cap={10}
              noun="entries"
              testId="matter-cause-list-cap"
              className="mt-2"
            >
              {(visibleEntries) => (
            <ul className="flex flex-col gap-2.5">
              {visibleEntries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2"
                  data-testid={`cause-list-entry-${entry.id}`}
                >
                  <div>
                    <div className="text-sm font-medium text-[var(--color-ink)]">
                      Item {entry.item_number ?? "—"}
                    </div>
                    <div className="text-xs text-[var(--color-mute)]">
                      {/* Slice B (MOD-TS-001-C, 2026-04-25). Render
                          resolved_bench as clickable per-judge links
                          when populated; fall back to the free-text
                          bench_name otherwise. */}
                      {entry.resolved_bench && entry.resolved_bench.length > 0 ? (
                        <span data-testid="cause-list-bench-resolved">
                          {entry.resolved_bench.map((m, i) => (
                            <span key={m.judge_id}>
                              {i > 0 ? " · " : ""}
                              <Link
                                href={`/app/courts/judges/${m.judge_id}`}
                                className="text-[var(--color-brand-600)] hover:underline"
                                title={
                                  m.confidence === "initial_surname"
                                    ? "Resolved via initial+surname match"
                                    : "Exact alias match"
                                }
                              >
                                {m.matched_alias || "judge"}
                              </Link>
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span>{entry.bench_name ?? "—"}</span>
                      )}
                      {" · "}
                      {formatLegalDate(entry.listing_date)}
                    </div>
                  </div>
                  <StatusBadge status={entry.stage ?? "unknown"} />
                </li>
              ))}
            </ul>
              )}
            </CappedList>
          )}
        </CardContent>
      </Card>

      <CurrentDocumentIdsContext.Provider value={currentDocumentIds}>
      <ProceedingIntelligenceSection
        matterId={matterId}
        response={proceedingQuery.data}
        isLoading={proceedingQuery.isPending}
        isError={proceedingQuery.isError}
      />

      <MockHearingSection
        matterId={matterId}
        response={mockHearingQuery.data}
        isLoading={mockHearingQuery.isPending}
        isError={mockHearingQuery.isError}
        readiness={mockReadinessQuery.data}
        readinessLoading={mockReadinessQuery.isPending}
        readinessError={mockReadinessQuery.isError}
        readinessRefreshing={mockReadinessQuery.isFetching}
        onRefreshReadiness={() => void mockReadinessQuery.refetch()}
        isRunningAffidavit={runAffidavitMutation.isPending}
        onRunAffidavit={(attachmentId) => runAffidavitMutation.mutate(attachmentId)}
        canRun={canRunMockHearing}
        responseDraft={mockResponseDraft}
        isStarting={startMockMutation.isPending}
        isSubmitting={submitMockResponseMutation.isPending}
        isCompleting={completeMockMutation.isPending}
        onStart={() => startMockMutation.mutate()}
        onResponseDraftChange={setMockResponseDraft}
        onSubmit={(sessionId, questionId, elapsedSeconds) => {
          const text = mockResponseDraft.trim();
          if (!text) return;
          submitMockResponseMutation.mutate({
            sessionId,
            questionId,
            responseText: text,
            elapsedSeconds,
          });
        }}
        onComplete={(sessionId) => completeMockMutation.mutate(sessionId)}
      />

      <HearingCoachSection
        matterId={matterId}
        mockHearings={mockHearingQuery.data}
        status={hearingCoachQuery.data}
        report={generateCoachMutation.data}
        isLoading={hearingCoachQuery.isPending}
        isError={hearingCoachQuery.isError}
        canRun={canRunMockHearing}
        acknowledged={coachAcknowledged}
        isGenerating={generateCoachMutation.isPending}
        onAcknowledgedChange={setCoachAcknowledged}
        onGenerate={(sessionId) => generateCoachMutation.mutate(sessionId)}
      />
      </CurrentDocumentIdsContext.Provider>

      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Orders on file</CardTitle>
            <CardDescription>
              Order sheet metadata, interim flags, and stay status.
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <ValidatedAddCourtOrderDialog matterId={matterId} />
            <Button
              type="button"
              size="sm"
              variant={orderSort === "latest" ? "secondary" : "outline"}
              onClick={() => setOrderSort("latest")}
            >
              Latest
            </Button>
            <Button
              type="button"
              size="sm"
              variant={orderSort === "oldest" ? "secondary" : "outline"}
              onClick={() => setOrderSort("oldest")}
            >
              Oldest
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {data.court_orders.length === 0 ? (
            <EmptyState
              icon={ScrollText}
              title="No orders attached"
              description="Add an order manually, or run court sync to import them. Orders here also show up in the documents page Linked-order selector."
              action={<ValidatedAddCourtOrderDialog matterId={matterId} triggerLabel="Add the first order" />}
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {sortedOrders.map((order) => (
                <li
                  key={order.id}
                  id={`matter-court-order-${order.id}`}
                  className="rounded-xl border border-[var(--color-line)] bg-white p-4 scroll-mt-24"
                  data-testid={`matter-court-order-${order.id}`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                      {order.title ?? "Order"}
                    </h3>
                    <span className="text-xs text-[var(--color-mute-2)]">
                      {formatLegalDate(order.order_date)}
                    </span>
                  </div>
                  <div className="mt-2">
                    <OrderBadges order={order} />
                  </div>
                  {order.bench_name || order.judge_names?.length ? (
                    <p className="mt-1.5 text-xs text-[var(--color-mute-2)]">
                      {[order.bench_name, ...(order.judge_names ?? [])]
                        .filter(Boolean)
                        .join(" - ")}
                    </p>
                  ) : null}
                  {order.summary ? (
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-mute)]">
                      {order.summary}
                    </p>
                  ) : null}
                  {/* BUG-042 (Hari 2026-05-11): when an order has an
                      attached document (uploaded via AddCourtOrderDialog
                      or the Documents tab's linked-order selector),
                      surface a View affordance on the hearings page
                      itself. The order card is the natural place users
                      look after upload — sending them to the Documents
                      tab to find their own file is the upload-but-no-
                      view anti-pattern (memory:
                      feedback_root_cause_patterns_2026_04_22 #5,
                      feedback_brutal_bug_fixing_2026_04_26 #2). */}
                  {order.order_attachment_id && order.order_attachment_removed ? (
                    <p
                      className="mt-3 text-xs text-[var(--color-mute)]"
                      data-testid={`matter-court-order-document-removed-${order.id}`}
                    >
                      Source document removed. This order record is unchanged.
                    </p>
                  ) : order.order_attachment_id ? (
                    <div className="mt-3">
                      <Button
                        variant="ghost"
                        size="sm"
                        href={`/app/matters/${matterId}/documents/${order.order_attachment_id}/view`}
                        data-testid={`matter-court-order-view-${order.id}`}
                      >
                        <Eye className="h-4 w-4" aria-hidden /> View order document
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


// ScheduleHearingDialog moved to apps/web/components/matters/ScheduleHearingDialog.tsx
// (2026-04-30) so the matter cockpit empty-state can mount the same
// affordance — BUG-019/025 durable closure.


// Strict Ledger #5 (BUG-013 in-app visibility, 2026-04-22): renders
// the queued / sent / delivered / failed reminders for a single
// hearing as an inline strip under the hearing summary. Hari's bug
// asked for "in-platform + email notifications" — email lands in
// the inbox; this strip is the in-platform half. The text shows
// the offset relative to the hearing date so the user can verify
// at a glance that T-24h and T-1h are queued for tomorrow's 4pm
// listing without opening the admin dashboard.
// Why an order was not read for things to comply with, in a lawyer's words.
const ORDER_NOT_READ_LABELS: Record<string, string> = {
  order_text_missing: "The order has no text to read",
  // Also sent for a scan that needs OCR and for a file with too little text,
  // so it must not promise that reading is under way.
  text_extraction_pending: "No readable text has been found in this document yet",
  text_extraction_failed: "The document's text could not be read",
  source_missing: "The order or document this was to be read from is missing",
  matter_disposed: "Not read: the matter is disposed",
};

const PROCEEDING_SIGNAL_LABELS: Record<string, string> = {
  next_hearing: "Next hearing",
  filing_defect: "Filing defect",
  compliance_direction: "Compliance direction",
  reply_affidavit_deadline: "Reply / affidavit deadline",
  counsel_appearance: "Counsel appearance",
  interim_observation: "Interim observation",
  order_kind: "Order kind",
  action_required: "Action required",
};

function provenanceSourcePath(
  matterId: string | undefined,
  sourceType: string | null | undefined,
  sourceId: string | null | undefined,
  orders: WorkspaceCourtOrder[] = [],
): { path: string; label: string } | null {
  if (!matterId) return null;
  const encodedMatter = encodeURIComponent(matterId);
  if (sourceType === "matter_court_order" && sourceId) {
    const matched = orders.find((o) => o.id === sourceId);
    if (matched?.order_attachment_id && !matched.order_attachment_removed) {
      return {
        path: `/app/matters/${encodedMatter}/documents/${encodeURIComponent(matched.order_attachment_id)}/view`,
        label: matched.title ? `Open order: ${matched.title}` : "Open court order",
      };
    }
    return {
      path: `#matter-court-order-${encodeURIComponent(sourceId)}`,
      label: matched?.title ? `View order: ${matched.title}` : "View court order",
    };
  }
  if (sourceType === "matter_hearing" && sourceId) {
    return {
      path: `/app/matters/${encodedMatter}/hearings?hearing=${encodeURIComponent(sourceId)}`,
      label: "View hearing entry",
    };
  }
  if ((sourceType === "matter_cause_list_entry" || sourceType === "cause_list") && sourceId) {
    return {
      path: `#cause-list-entry-${encodeURIComponent(sourceId)}`,
      label: "View cause-list entry",
    };
  }
  if (sourceType === "case_tracking" || sourceType === "tracked_case" || sourceType === "court_sync") {
    return {
      path: `/app/case-tracking?matterId=${encodedMatter}`,
      label: "Open case tracking",
    };
  }
  if (sourceType === "notice" || sourceType === "matter_attachment") {
    return {
      path: `/app/matters/${encodedMatter}/notices`,
      label: "Open notices",
    };
  }
  return null;
}

export function NextHearingProvenanceSection({
  matterId,
  orders,
  response,
  isLoading,
  isError,
  error,
  isSuccess,
  onRetry,
  onDecide,
  isPending,
}: {
  matterId?: string;
  orders?: WorkspaceCourtOrder[];
  response: NextHearingHistoryResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isSuccess: boolean;
  onRetry: () => Promise<unknown> | unknown;
  onDecide: (suggestionId: string, action: "accept" | "reject") => void;
  isPending: boolean;
}) {
  const pending = response?.suggestions.filter((item) => item.status === "pending") ?? [];
  const history = response?.history ?? [];
  return (
    <Card className="lg:col-span-2" data-testid="next-hearing-provenance">
      <CardHeader>
        <CardTitle>Next hearing provenance</CardTitle>
        <CardDescription>Review automatic hearing-date suggestions and source history.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div
            className="grid gap-4 lg:grid-cols-2"
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="next-hearing-provenance-loading"
          >
            <span className="sr-only">Loading hearing suggestions and source history.</span>
            <div className="flex flex-col gap-2" aria-hidden="true">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
            <div className="flex flex-col gap-2" aria-hidden="true">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          </div>
        ) : isError ? (
          <QueryErrorState
            error={error}
            title="Could not load hearing suggestions and history"
            onRetry={onRetry}
          />
        ) : isSuccess ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-2 text-sm font-medium text-[var(--color-ink)]">
                Suggestions
              </div>
              {pending.length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]">No pending suggestions.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {pending.map((suggestion) => {
                    const sourceNav = provenanceSourcePath(
                      matterId,
                      suggestion.source_ref_type,
                      suggestion.source_ref_id,
                      orders,
                    );
                    return (
                    <li
                      key={suggestion.id}
                      className="rounded-lg border border-[var(--color-line)] p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-medium text-[var(--color-ink)]">
                            {formatDateTime(suggestion.suggested_date)}
                          </div>
                          <div className="text-xs text-[var(--color-mute)]">
                            {codeLabel(suggestion.source, HEARING_DATE_SOURCE_LABELS)} - {codeLabel(suggestion.reason, HEARING_DATE_HOLD_LABELS) || "review required"}
                          </div>
                          {sourceNav ? (
                            <div className="mt-1">
                              <Link
                                href={sourceNav.path}
                                className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                                data-testid={`provenance-suggestion-source-${suggestion.id}`}
                              >
                                {sourceNav.label}
                              </Link>
                            </div>
                          ) : null}
                        </div>
                        <StatusBadge status={suggestion.confidence_label} />
                      </div>
                      <div className="mt-3 flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => onDecide(suggestion.id, "accept")}
                          disabled={isPending}
                        >
                          Accept
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onDecide(suggestion.id, "reject")}
                          disabled={isPending}
                        >
                          Reject
                        </Button>
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div>
              <div className="mb-2 text-sm font-medium text-[var(--color-ink)]">
                History
              </div>
              {history.length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]">No history recorded yet.</p>
              ) : (
                // The API returns the latest 100 changes (next_hearing.list_next_hearing_history).
                <CappedList
                  items={history}
                  cap={8}
                  noun="changes"
                  serverLimit={100}
                  testId="next-hearing-history-cap"
                  className="mt-2"
                >
                  {(visibleHistory) => (
                <ul className="flex max-h-64 flex-col gap-2 overflow-auto">
                  {visibleHistory.map((row) => {
                    const sourceNav = provenanceSourcePath(
                      matterId,
                      row.source_ref_type,
                      row.source_ref_id,
                      orders,
                    );
                    return (
                    <li
                      key={row.id}
                      className="rounded-lg bg-[var(--color-bg)] px-3 py-2 text-sm"
                    >
                      <div className="font-medium text-[var(--color-ink)]">
                        {row.old_date ? formatDateTime(row.old_date) : "Not set"}
                        {" -> "}
                        {row.new_date ? formatDateTime(row.new_date) : "Not set"}
                      </div>
                      <div className="text-xs text-[var(--color-mute)]">
                        {codeLabel(row.source, HEARING_DATE_SOURCE_LABELS)} - {codeLabel(row.change_reason, HEARING_DATE_REASON_LABELS) || "Updated"}{" "}
                        {row.manual_lock ? "- manual lock" : ""}
                      </div>
                      {sourceNav ? (
                        <div className="mt-1">
                          <Link
                            href={sourceNav.path}
                            className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                            data-testid={`provenance-history-source-${row.id}`}
                          >
                            {sourceNav.label}
                          </Link>
                        </div>
                      ) : null}
                    </li>
                    );
                  })}
                </ul>
                  )}
                </CappedList>
              )}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function ComplianceReviewSection({
  response,
  isLoading,
  isError,
  error,
  isSuccess,
  onRetry,
  onAction,
  isPending,
  canRetryAttachmentProcessing,
  retryingAttachmentId,
  onRetryAttachment,
}: {
  response: MatterComplianceListResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isSuccess: boolean;
  onRetry: () => Promise<unknown> | unknown;
  onAction: (itemId: string, action: "confirm" | "reject" | "waive" | "complete") => void;
  isPending: boolean;
  canRetryAttachmentProcessing: boolean;
  retryingAttachmentId: string | null;
  onRetryAttachment: (attachmentId: string) => void;
}) {
  const activeItems =
    response?.items.filter((item) => item.review_status !== "rejected") ?? [];
  const runs = response?.runs ?? [];
  return (
    <Card className="lg:col-span-2" data-testid="matter-compliance-panel">
      <CardHeader>
        <CardTitle>Compliance review</CardTitle>
        <CardDescription>
          Court-order directions are source-backed and stay review-required until confirmed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div
            className="flex flex-col gap-2"
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="matter-compliance-loading"
          >
            <span className="sr-only">Loading compliance items.</span>
            <Skeleton className="h-12 w-full" aria-hidden="true" />
            <Skeleton className="h-12 w-full" aria-hidden="true" />
          </div>
        ) : isError ? (
          <QueryErrorState
            error={error}
            title="Could not load compliance review"
            onRetry={onRetry}
          />
        ) : isSuccess ? (
          <div className="flex flex-col gap-4">
            <ComplianceExtractionRuns
              runs={runs}
              canRetryAttachmentProcessing={canRetryAttachmentProcessing}
              retryingAttachmentId={retryingAttachmentId}
              onRetryAttachment={onRetryAttachment}
            />
            {activeItems.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="No compliance items"
                description="Create or upload a court order with extractable text to populate review items."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {activeItems.map((item) => (
                  <li key={item.id} className="rounded-xl border border-[var(--color-line)] bg-white p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-[var(--color-ink)]">{item.description}</div>
                        <div className="mt-1 text-xs text-[var(--color-mute)]">
                          {item.due_on ? `Due ${formatDateTime(item.due_on)}` : "Due date not available"} - {item.responsible_party ?? "Responsible party not available"}
                        </div>
                      </div>
                      <StatusBadge status={item.review_status} />
                    </div>
                    <p className="mt-2 line-clamp-3 text-sm text-[var(--color-ink-2)]">
                      {item.source_snippet}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {item.review_status === "review_required" ? (
                        <>
                          <Button size="sm" onClick={() => onAction(item.id, "confirm")} disabled={isPending}>
                            Confirm
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => onAction(item.id, "reject")} disabled={isPending}>
                            Reject
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => onAction(item.id, "waive")} disabled={isPending}>
                            Waive
                          </Button>
                        </>
                      ) : null}
                      {(item.review_status === "confirmed" || item.review_status === "edited") &&
                      item.status !== "completed" ? (
                        <Button size="sm" variant="outline" onClick={() => onAction(item.id, "complete")} disabled={isPending}>
                          Complete
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ComplianceExtractionRuns({
  runs,
  canRetryAttachmentProcessing,
  retryingAttachmentId,
  onRetryAttachment,
}: {
  runs: MatterComplianceExtractionRun[];
  canRetryAttachmentProcessing: boolean;
  retryingAttachmentId: string | null;
  onRetryAttachment: (attachmentId: string) => void;
}) {
  if (runs.length === 0) return null;
  return (
    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
      <div className="mb-2 text-sm font-medium text-[var(--color-ink)]">
        Extraction status
      </div>
      {/* The API returns the latest 50 runs (compliance_extraction.list_compliance). */}
      <CappedList
        items={runs}
        cap={4}
        noun="runs"
        serverLimit={50}
        testId="matter-compliance-run-cap"
        className="mt-2"
      >
        {(visibleRuns) => (
      <ul className="flex flex-col gap-2" data-testid="matter-compliance-run-list">
        {visibleRuns.map((run) => {
          const canProcessAttachment =
            Boolean(run.attachment_id) &&
            !run.attachment_removed &&
            canRetryAttachmentProcessing &&
            (run.status === "skipped" || run.status === "failed") &&
            (
              run.skip_reason === "text_extraction_pending" ||
              run.skip_reason === "text_extraction_failed"
            );
          return (
            <li
              key={run.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-3 py-2 text-xs"
              data-testid={`matter-compliance-run-${run.id}`}
            >
              <div className="min-w-0">
                <div className="font-medium text-[var(--color-ink)]">
                  {run.attachment_id
                    ? run.attachment_removed
                      ? "Uploaded order document (source document removed)"
                      : "Uploaded order document"
                    : "Court order"}{" "}
                  - {codeLabel(run.status)}
                </div>
                <div className="text-[var(--color-mute)]">
                  {run.skip_reason
                    ? codeLabel(run.skip_reason, ORDER_NOT_READ_LABELS)
                    : (run.error_message_redacted ?? "Source text reviewed")}
                </div>
              </div>
              {canProcessAttachment && run.attachment_id ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={retryingAttachmentId === run.attachment_id}
                  onClick={() => onRetryAttachment(run.attachment_id as string)}
                  data-testid={`matter-compliance-process-${run.attachment_id}`}
                >
                  {retryingAttachmentId === run.attachment_id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Process order document
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
        )}
      </CappedList>
    </div>
  );
}

function ProceedingIntelligenceSection({
  matterId,
  response,
  isLoading,
  isError,
}: {
  matterId: string;
  response: ProceedingIntelligenceResponse | undefined;
  isLoading: boolean;
  isError: boolean;
}) {
  const orders = response?.orders ?? [];
  const supportedOrders = orders.filter((order) => order.signals.length > 0);
  const pending = response?.pending_compliance_items ?? [];

  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Proceeding intelligence</CardTitle>
          <CardDescription>
            Source-backed directions, hearing dates, defects, and compliance items
            extracted from recent order sheets.
          </CardDescription>
        </div>
        {pending.length > 0 ? <StatusBadge status={`${pending.length} pending`} /> : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="grid gap-2 md:grid-cols-3" data-testid="proceeding-loading">
            <div className="h-16 rounded-lg bg-[var(--color-bg-2)]" />
            <div className="h-16 rounded-lg bg-[var(--color-bg-2)]" />
            <div className="h-16 rounded-lg bg-[var(--color-bg-2)]" />
          </div>
        ) : isError ? (
          <p className="text-sm text-[var(--color-danger-500,#c53030)]">
            Proceeding intelligence could not be loaded.
          </p>
        ) : orders.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No proceeding sheets yet"
            description="Order-sheet intelligence appears after a court sync or manual order import with raw source text."
          />
        ) : supportedOrders.length === 0 ? (
          <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
            <div className="text-sm font-medium text-[var(--color-ink)]">
              Insufficient source text
            </div>
            <p className="mt-1 text-sm text-[var(--color-mute)]">
              Raw order text is required before CaseOps can extract proceeding
              directions. Summaries are not used for task or deadline creation.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2 md:grid-cols-3">
              <ProceedingMetric label="Orders with signals" value={supportedOrders.length} />
              <ProceedingMetric label="Pending compliance" value={pending.length} />
              <ProceedingMetric label="Review state" value="Human review" />
            </div>
            <p className="text-xs leading-relaxed text-[var(--color-mute)]">
              {response?.disclaimer}
            </p>
            <div
              className="@container max-h-[24rem] overflow-y-auto overflow-x-auto overscroll-contain scrollbar-none"
              data-testid="proceeding-signals-table"
            >
              <table className="w-full border-separate border-spacing-0 text-left text-sm @min-[760px]:min-w-[760px] @max-[760px]:stacked-table">
                <thead className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                  <tr>
                    <th className="border-b border-[var(--color-line)] py-2 pr-3 font-medium">
                      Order
                    </th>
                    <th className="border-b border-[var(--color-line)] px-3 py-2 font-medium">
                      Direction
                    </th>
                    <th className="border-b border-[var(--color-line)] px-3 py-2 font-medium">
                      Due / hearing
                    </th>
                    <th className="border-b border-[var(--color-line)] px-3 py-2 font-medium">
                      Review
                    </th>
                    <th className="border-b border-[var(--color-line)] py-2 pl-3 font-medium">
                      Source
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {supportedOrders.flatMap((order) =>
                    order.signals.map((signal) => (
                      <ProceedingSignalRow
                        key={signal.id}
                        matterId={matterId}
                        order={order}
                        signal={signal}
                      />
                    )),
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ProceedingMetric({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2">
      <div className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
        {label}
      </div>
      <div className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
        {value}
      </div>
    </div>
  );
}

function signalDueText(signal: ProceedingSignal): string | null {
  if (signal.due_on) return `Due ${formatDateTime(signal.due_on)}`;
  if (signal.hearing_on) return `Hearing ${formatDateTime(signal.hearing_on)}`;
  return null;
}

function ProceedingSignalRow({
  matterId,
  order,
  signal,
}: {
  matterId: string;
  order: ProceedingOrderIntelligence;
  signal: ProceedingSignal;
}) {
  const dueText = signalDueText(signal);
  const currentDocumentIds = useContext(CurrentDocumentIdsContext);
  const sourceRemoved = sourceDocumentRemoved(currentDocumentIds, order.order_attachment_id);
  const attachmentPath = order.order_attachment_id
    ? `/app/matters/${encodeURIComponent(matterId)}/documents/${encodeURIComponent(order.order_attachment_id)}/view`
    : null;
  const externalOrderUrl = !attachmentPath ? externalHref(order.source_reference) : null;
  const internalOrderPath = !attachmentPath && !externalOrderUrl
    ? internalAppHref(order.source_reference)
    : null;
  const caseTrackingPath =
    !attachmentPath &&
    !externalOrderUrl &&
    !internalOrderPath &&
    order.source.includes("case_tracking")
      ? `/app/case-tracking?matterId=${encodeURIComponent(matterId)}`
      : null;
  const orderAnchor = `#matter-court-order-${encodeURIComponent(order.court_order_id)}`;
  return (
    <tr data-testid={`proceeding-signal-${signal.id}`}>
      <td data-label="Order" className="border-b border-[var(--color-line)] py-3 pr-3 align-top">
        <div className="font-medium text-[var(--color-ink)]">{order.title}</div>
        <div className="mt-0.5 text-xs text-[var(--color-mute)]">
          {formatDateTime(order.order_date)}
        </div>
      </td>
      <td data-label="Direction" className="border-b border-[var(--color-line)] px-3 py-3 align-top">
        <div className="font-medium text-[var(--color-ink)]">
          {PROCEEDING_SIGNAL_LABELS[signal.signal_type] ?? codeLabel(signal.signal_type)}
        </div>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--color-mute)]">
          {signal.source_snippet}
        </p>
      </td>
      <td data-label="Due / hearing" className="border-b border-[var(--color-line)] px-3 py-3 align-top text-sm text-[var(--color-ink-2)]">
        {dueText ?? "Not dated"}
      </td>
      <td data-label="Review" className="border-b border-[var(--color-line)] px-3 py-3 align-top">
        <div className="flex flex-col gap-1">
          <StatusBadge status={signal.review_status.replaceAll("_", " ")} />
          <span className="text-xs text-[var(--color-mute)]">
            Confidence {signal.confidence_label}
          </span>
        </div>
      </td>
      <td data-label="Source" className="border-b border-[var(--color-line)] py-3 pl-3 align-top">
        {sourceRemoved ? (
          <RemovedSourceNote />
        ) : attachmentPath ? (
          <Link
            href={attachmentPath}
            className="text-sm font-medium text-[var(--color-brand-700)] hover:underline"
          >
            View source
          </Link>
        ) : externalOrderUrl ? (
          <ExternalSourceLink
            href={order.source_reference}
            className="text-sm font-medium text-[var(--color-brand-700)] hover:underline"
          >
            View source
          </ExternalSourceLink>
        ) : internalOrderPath ? (
          <Link
            href={internalOrderPath}
            className="text-sm font-medium text-[var(--color-brand-700)] hover:underline"
          >
            View source
          </Link>
        ) : caseTrackingPath ? (
          <Link
            href={caseTrackingPath}
            className="text-sm font-medium text-[var(--color-brand-700)] hover:underline"
          >
            View source
          </Link>
        ) : (
          <a
            href={orderAnchor}
            className="text-sm font-medium text-[var(--color-brand-700)] hover:underline"
          >
            View source
          </a>
        )}
        {signal.generated_task_id || signal.generated_deadline_id ? (
          <div className="mt-1 text-xs text-[var(--color-mute)]">
            Linked task/deadline
          </div>
        ) : null}
      </td>
    </tr>
  );
}

function mockSourceHref(matterId: string, question: MockHearingQuestion): string {
  if (question.source_attachment_id) {
    return `/app/matters/${matterId}/documents/${question.source_attachment_id}/view`;
  }
  return `/app/matters/${matterId}/documents`;
}

function coachSourceHref(matterId: string, item: HearingCoachFeedbackItem): string {
  if (item.source_attachment_id) {
    return `/app/matters/${matterId}/documents/${item.source_attachment_id}/view`;
  }
  return `/app/matters/${matterId}/documents`;
}

function activeMockSession(
  response: MockHearingListResponse | undefined,
): MockHearingSession | null {
  const sessions = response?.sessions ?? [];
  return sessions.find((session) => session.status === "active") ?? response?.latest_session ?? null;
}

function currentMockQuestion(session: MockHearingSession | null): MockHearingQuestion | null {
  if (!session || session.status !== "active") return null;
  return (
    session.questions.find((question) => question.id === session.current_question_id) ??
    session.questions.find((question) => question.status === "pending") ??
    null
  );
}

function latestMockResponse(session: MockHearingSession | null) {
  const responses = (session?.questions ?? []).flatMap((question) => question.responses);
  return responses.sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

function HearingCoachSection({
  matterId,
  mockHearings,
  status,
  report,
  isLoading,
  isError,
  canRun,
  acknowledged,
  isGenerating,
  onAcknowledgedChange,
  onGenerate,
}: {
  matterId: string;
  mockHearings: MockHearingListResponse | undefined;
  status: HearingCoachStatusResponse | undefined;
  report: HearingCoachReportResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  canRun: boolean;
  acknowledged: boolean;
  isGenerating: boolean;
  onAcknowledgedChange: (value: boolean) => void;
  onGenerate: (sessionId: string) => void;
}) {
  const sessionId = status?.latest_session_id ?? activeMockSession(mockHearings)?.id ?? null;
  const responseCount = status?.response_count ?? 0;
  const canGenerate = Boolean(sessionId && acknowledged && canRun && responseCount > 0);
  return (
    <Card className="lg:col-span-2" data-testid="hearing-coach-section">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Hearing coach</CardTitle>
          <CardDescription>
            Transcript-first training aid from typed mock-hearing responses; not legal advice.
          </CardDescription>
        </div>
        {responseCount > 0 ? (
          <Button
            type="button"
            size="sm"
            disabled={!canGenerate || isGenerating}
            onClick={() => sessionId && onGenerate(sessionId)}
            data-testid="hearing-coach-generate"
          >
            {isGenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <BarChart3 className="h-4 w-4" aria-hidden />
            )}
            Generate coach report
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="grid gap-2 md:grid-cols-3" data-testid="hearing-coach-loading">
            <div className="h-20 rounded-lg bg-[var(--color-bg-2)]" />
            <div className="h-20 rounded-lg bg-[var(--color-bg-2)]" />
            <div className="h-20 rounded-lg bg-[var(--color-bg-2)]" />
          </div>
        ) : isError ? (
          <p className="text-sm text-[var(--color-danger-500,#c53030)]">
            Hearing coach status could not be loaded.
          </p>
        ) : responseCount === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No typed responses yet"
            description="Start a mock hearing and submit at least one typed response before running the hearing coach."
          />
        ) : (
          <div className="grid gap-4 xl:grid-cols-[0.85fr_1.15fr]">
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={status?.status ?? "consent_required"} />
                <span className="text-xs text-[var(--color-mute)]">
                  {responseCount} typed response{responseCount === 1 ? "" : "s"}
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[var(--color-mute)]">
                {status?.disclaimer ??
                  "Hearing coach is a transcript-first training aid; not legal advice."}
              </p>
              <label className="mt-4 flex items-start gap-2 text-sm text-[var(--color-ink-2)]">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 rounded border-[var(--color-line)]"
                  checked={acknowledged}
                  onChange={(event) => onAcknowledgedChange(event.target.checked)}
                  data-testid="hearing-coach-consent"
                />
                <span>
                  I acknowledge this report uses typed practice responses and source-linked
                  mock hearing material as a preparation aid for counsel review.
                </span>
              </label>
              {!canRun ? (
                <p className="mt-3 text-xs text-[var(--color-mute)]">
                  A team member with hearing preparation access can generate the report.
                </p>
              ) : null}
              {status?.limitation_notes?.length ? (
                <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-[var(--color-mute)]">
                  {status.limitation_notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
            </div>

            {report ? (
              <div className="space-y-4" data-testid="hearing-coach-report">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <MockMetric
                    label="Clarity"
                    value={report.metrics.average_clarity_score}
                  />
                  <MockMetric
                    label="Completeness"
                    value={report.metrics.average_completeness_score}
                  />
                  <MockMetric
                    label="Source refs"
                    value={report.metrics.source_reference_used_count}
                  />
                  <MockMetric
                    label="Review flags"
                    value={report.metrics.review_required_count}
                  />
                </div>
                <div className="grid gap-3">
                  {report.feedback_items.map((item) => (
                    <HearingCoachFeedbackRow
                      key={item.response_id}
                      matterId={matterId}
                      item={item}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-[var(--color-line)] bg-white p-4 text-sm text-[var(--color-mute)]">
                A coach report appears here after acknowledgement and generation.
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function HearingCoachFeedbackRow({
  matterId,
  item,
}: {
  matterId: string;
  item: HearingCoachFeedbackItem;
}) {
  const currentDocumentIds = useContext(CurrentDocumentIdsContext);
  const sourceRemoved = sourceDocumentRemoved(currentDocumentIds, item.source_attachment_id);
  return (
    <div
      className="rounded-lg border border-[var(--color-line)] bg-white p-4"
      data-testid="hearing-coach-feedback-item"
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={item.review_required ? "review_required" : "supported"} />
        <span className="text-xs text-[var(--color-mute)]">
          Clarity {item.clarity_score} / Completeness {item.completeness_score}
        </span>
      </div>
      <p className="mt-2 text-sm font-medium text-[var(--color-ink)]">
        {item.question_text}
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--color-mute)]">
            Typed response
          </div>
          <p className="mt-1 text-sm text-[var(--color-ink-2)]">
            {item.transcript_excerpt}
          </p>
        </div>
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--color-mute)]">
            Source quote
          </div>
          <p className="mt-1 text-sm text-[var(--color-ink-2)]">{item.source_quote}</p>
          {sourceRemoved ? (
            <RemovedSourceNote />
          ) : (
            <Button href={coachSourceHref(matterId, item)} variant="ghost" size="sm" className="mt-2">
              View source
            </Button>
          )}
        </div>
      </div>
      <dl className="mt-3 grid gap-2 text-xs text-[var(--color-mute)] md:grid-cols-2">
        <MockFact
          label="Answered question"
          value={item.answered_question ? "Yes" : "Needs direct answer"}
        />
        <MockFact
          label="Source reference"
          value={item.source_reference_used ? "Present" : "Missing"}
        />
        <MockFact
          label="Unsupported assertions"
          value={String(item.unsupported_assertion_count)}
        />
        <MockFact label="Contradictions" value={String(item.contradiction_count)} />
        <MockFact
          label="Exhibit reference"
          value={item.missing_exhibit_reference ? "Missing" : "Present"}
        />
        <MockFact
          label="Response length"
          value={item.overlong_response_marker ? "Condense" : "Within range"}
        />
      </dl>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-[var(--color-mute)]">
        {item.improvement_checklist.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </div>
  );
}

function MockHearingSection({
  matterId,
  response,
  isLoading,
  isError,
  readiness,
  readinessLoading,
  readinessError,
  readinessRefreshing,
  onRefreshReadiness,
  isRunningAffidavit,
  onRunAffidavit,
  canRun,
  responseDraft,
  isStarting,
  isSubmitting,
  isCompleting,
  onStart,
  onResponseDraftChange,
  onSubmit,
  onComplete,
}: {
  matterId: string;
  response: MockHearingListResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  readiness: MockHearingReadinessResponse | undefined;
  readinessLoading: boolean;
  readinessError: boolean;
  readinessRefreshing: boolean;
  onRefreshReadiness: () => void;
  isRunningAffidavit: boolean;
  onRunAffidavit: (attachmentId: string) => void;
  canRun: boolean;
  responseDraft: string;
  isStarting: boolean;
  isSubmitting: boolean;
  isCompleting: boolean;
  onStart: () => void;
  onResponseDraftChange: (value: string) => void;
  onSubmit: (sessionId: string, questionId: string | null, elapsedSeconds: number) => void;
  onComplete: (sessionId: string) => void;
}) {
  const currentDocumentIds = useContext(CurrentDocumentIdsContext);
  const session = activeMockSession(response);
  const question = currentMockQuestion(session);
  const latestResponse = latestMockResponse(session);
  const scorecard = session?.scorecard;
  const ready = readiness?.ready === true;
  const questionStartedAtRef = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!question?.id) return;
    if (questionStartedAtRef.current[question.id] === undefined) {
      questionStartedAtRef.current[question.id] = Date.now();
    }
  }, [question?.id]);
  const readinessPanel = readiness ? (
    <MockHearingReadinessPanel
      matterId={matterId}
      readiness={readiness}
      canRun={canRun}
      isRunning={isRunningAffidavit}
      isRefreshing={readinessRefreshing}
      onRunAffidavitIntelligence={onRunAffidavit}
      onRefresh={onRefreshReadiness}
    />
  ) : readinessError ? (
    <p role="alert" className="text-sm text-[var(--color-danger-600)]">
      Mock hearing prerequisites could not be checked.{" "}
      <button type="button" className="underline" onClick={onRefreshReadiness}>
        Retry
      </button>
    </p>
  ) : null;
  return (
    <Card className="lg:col-span-2" data-testid="mock-hearing-section">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Mock hearing</CardTitle>
          <CardDescription>
            Text practice from affidavit question banks with source-linked feedback; not
            legal advice.
          </CardDescription>
        </div>
        {canRun ? (
          <Button
            type="button"
            size="sm"
            // Impossible until the server confirms the question bank exists.
            disabled={isStarting || !ready}
            aria-describedby={readiness && !ready ? "mock-hearing-readiness-detail" : undefined}
            title={
              readinessLoading
                ? "Checking prerequisites"
                : !ready
                  ? readiness?.next_action_detail
                  : undefined
            }
            onClick={onStart}
            data-testid="mock-hearing-start"
          >
            {isStarting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PlayCircle className="h-4 w-4" aria-hidden />
            )}
            Start session
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="grid gap-2 md:grid-cols-3" data-testid="mock-hearing-loading">
            <div className="h-20 rounded-lg bg-[var(--color-bg-2)]" />
            <div className="h-20 rounded-lg bg-[var(--color-bg-2)]" />
            <div className="h-20 rounded-lg bg-[var(--color-bg-2)]" />
          </div>
        ) : isError ? (
          <p className="text-sm text-[var(--color-danger-500,#c53030)]">
            Mock hearing sessions could not be loaded.
          </p>
        ) : !session ? (
          readiness && !ready ? (
            readinessPanel
          ) : (
            <div className="grid gap-3">
              {readinessError ? readinessPanel : null}
              <EmptyState
                icon={HelpCircle}
                title="No mock hearing sessions"
                description={
                  ready
                    ? (readiness?.next_action_detail ?? "") +
                      " Start a text practice session when you are ready."
                    : "Checking what a mock hearing session needs."
                }
              />
            </div>
          )
        ) : (
          <div className="grid gap-4 xl:grid-cols-[1fr_0.8fr]">
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={session.status} />
                <StatusBadge status={session.review_status} />
                <span className="text-xs text-[var(--color-mute)]">
                  {session.questions.length} source-backed questions
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[var(--color-mute)]">
                {session.disclaimer}
              </p>
              {question ? (
                <div className="mt-4" data-testid="mock-hearing-current-question">
                  <div className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                    Question {question.turn_index + 1}
                  </div>
                  <p className="mt-1 text-base font-semibold text-[var(--color-ink)]">
                    {question.question_text}
                  </p>
                  <p className="mt-2 text-sm text-[var(--color-mute)]">{question.reason}</p>
                  <div className="mt-3 rounded-md border border-[var(--color-line)] bg-white p-3">
                    <div className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--color-mute)]">
                      Source quote
                    </div>
                    <p className="mt-1 text-sm text-[var(--color-ink-2)]">
                      {question.source_quote}
                    </p>
                    {sourceDocumentRemoved(currentDocumentIds, question.source_attachment_id) ? (
                      <RemovedSourceNote />
                    ) : (
                      <Button
                        href={mockSourceHref(matterId, question)}
                        variant="ghost"
                        size="sm"
                        className="mt-2"
                      >
                        View source
                      </Button>
                    )}
                  </div>
                  <label className="mt-4 block text-sm font-medium text-[var(--color-ink)]">
                    Typed response
                  </label>
                  <Textarea
                    className="mt-1 min-h-28"
                    value={responseDraft}
                    onChange={(event) => onResponseDraftChange(event.target.value)}
                    placeholder="Record the answer exactly as prepared."
                    data-testid="mock-hearing-response-input"
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={isSubmitting || responseDraft.trim().length === 0}
                      onClick={() => {
                        const startedAt =
                          questionStartedAtRef.current[question.id] ?? Date.now();
                        const elapsedSeconds = Math.max(
                          1,
                          Math.round((Date.now() - startedAt) / 1000),
                        );
                        onSubmit(session.id, question.id, elapsedSeconds);
                      }}
                      data-testid="mock-hearing-submit-response"
                    >
                      {isSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <Send className="h-4 w-4" aria-hidden />
                      )}
                      Submit response
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isCompleting}
                      onClick={() => onComplete(session.id)}
                      data-testid="mock-hearing-complete"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden />
                      Complete
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-4 rounded-md border border-[var(--color-line)] bg-white p-3">
                  <div className="text-sm font-medium text-[var(--color-ink)]">
                    All questions answered
                  </div>
                  <p className="mt-1 text-sm text-[var(--color-mute)]">
                    Complete the session to freeze the preparation report.
                  </p>
                  {session.status === "active" ? (
                    <Button
                      type="button"
                      size="sm"
                      className="mt-3"
                      disabled={isCompleting}
                      onClick={() => onComplete(session.id)}
                      data-testid="mock-hearing-complete"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden />
                      Complete
                    </Button>
                  ) : null}
                </div>
              )}
            </div>

            <div className="space-y-4">
              {scorecard ? (
                <div
                  className="grid grid-cols-2 gap-2"
                  data-testid="mock-hearing-scorecard"
                >
                  <MockMetric label="Answered" value={scorecard.answered_questions} />
                  <MockMetric label="Review flags" value={scorecard.review_required_count} />
                  <MockMetric label="New assertions" value={scorecard.unsupported_assertion_count} />
                  <MockMetric
                    label="Document gaps"
                    value={scorecard.missing_document_reference_count}
                  />
                  {scorecard.average_response_seconds != null ? (
                    <MockMetric
                      label="Avg response"
                      value={`${Math.round(scorecard.average_response_seconds)}s`}
                    />
                  ) : null}
                </div>
              ) : null}
              {latestResponse ? (
                <div
                  className="rounded-lg border border-[var(--color-line)] bg-white p-4"
                  data-testid="mock-hearing-feedback"
                >
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <StatusBadge status={latestResponse.confidence_label} />
                    {latestResponse.review_required ? (
                      <StatusBadge status="review_required" />
                    ) : null}
                  </div>
                  <p className="text-sm font-medium text-[var(--color-ink)]">
                    {latestResponse.feedback_text}
                  </p>
                  <dl className="mt-3 grid gap-2 text-xs text-[var(--color-mute)]">
                    <MockFact
                      label="Answered question"
                      value={latestResponse.answered_question ? "Yes" : "Needs work"}
                    />
                    <MockFact
                      label="Consistent with affidavit"
                      value={latestResponse.consistency_with_affidavit ? "Yes" : "Review"}
                    />
                    <MockFact
                      label="Unsupported assertion"
                      value={latestResponse.unsupported_assertion_added ? "Flagged" : "None"}
                    />
                    <MockFact
                      label="Document reference"
                      value={
                        latestResponse.missing_document_reference ? "Missing" : "Present"
                      }
                    />
                  </dl>
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--color-line)] bg-white p-4 text-sm text-[var(--color-mute)]">
                  Feedback appears after the first typed response.
                </div>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MockMetric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-[var(--color-line)] bg-white px-3 py-2">
      <div className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
        {label}
      </div>
      <div className="mt-1 text-sm font-semibold text-[var(--color-ink)]">{value}</div>
    </div>
  );
}

function MockFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt>{label}</dt>
      <dd className="font-medium text-[var(--color-ink-2)]">{value}</dd>
    </div>
  );
}

type OtherCalendarSync = { provider: string; sync: CalendarEventSyncRecord };

const SYNC_FAILED = new Set(["failed", "dead_letter"]);

/** One calendar's state for a hearing, in words: status, last sync, last error. */
function calendarSyncLine(sync: CalendarEventSyncRecord): string {
  const parts = [codeLabel(sync.sync_status, CALENDAR_SYNC_STATUS_LABELS)];
  if (sync.last_synced_at) {
    parts.push(`last synced ${formatLegalDateTime(sync.last_synced_at)}`);
  }
  if (sync.last_error) parts.push(sync.last_error);
  return parts.join(" · ");
}

/** Sync state for a hearing, one line per calendar, each under its own name. */
function CalendarSyncLines({
  hearingId,
  syncs,
}: {
  hearingId: string;
  syncs: OtherCalendarSync[];
}) {
  if (syncs.length === 0) return null;
  return (
    <ul className="flex basis-full flex-col gap-1 text-xs text-[var(--color-mute)]">
      {syncs.map(({ provider, sync }) => (
        <li key={sync.id} data-testid={`hearing-calendar-sync-${provider || "other"}-${hearingId}`}>
          {codeLabel(provider, CALENDAR_PROVIDER_LABELS) || "Another calendar"}:{" "}
          {calendarSyncLine(sync)}
          {SYNC_FAILED.has(sync.sync_status) || sync.last_error ? (
            <>
              {" "}
              <Link href="/app/calendar" className="underline">
                Open Calendar
              </Link>{" "}
              to reconnect and sync again.
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function HearingOutlookSync({
  hearing,
  sync,
  otherSyncs,
  hasConnection,
  isPending,
  onSync,
}: {
  hearing: WorkspaceHearing;
  sync: CalendarEventSyncRecord | undefined;
  otherSyncs: OtherCalendarSync[];
  hasConnection: boolean;
  isPending: boolean;
  onSync: () => void;
}) {
  // BUG-044 (Hari 2026-05-11): if the user has no Outlook connection,
  // the Sync button always 409s. Render a Connect-Outlook link
  // instead — the action the user actually needs. Disable the broken
  // action; do not rely on toast copy alone.
  if (!hasConnection) {
    return (
      <div
        className="mt-3 flex flex-wrap items-center gap-2 text-xs"
        data-testid={`hearing-outlook-status-${hearing.id}`}
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          href="/app/calendar"
          data-testid={`hearing-outlook-connect-${hearing.id}`}
        >
          <CalendarCheck className="h-3.5 w-3.5" aria-hidden /> Connect Outlook
        </Button>
        <span className="text-[var(--color-mute)]">
          Connect Outlook to sync this hearing.
        </span>
        {/* A record left by a disconnected Outlook account is still shown. */}
        <CalendarSyncLines
          hearingId={hearing.id}
          syncs={sync ? [{ provider: "outlook", sync }, ...otherSyncs] : otherSyncs}
        />
      </div>
    );
  }
  return (
    <div
      className="mt-3 flex flex-wrap items-center gap-2 text-xs"
      data-testid={`hearing-outlook-status-${hearing.id}`}
    >
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={onSync}
        data-testid={`hearing-outlook-sync-${hearing.id}`}
      >
        {isPending ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Syncing
          </>
        ) : (
          <>
            <CalendarCheck className="h-3.5 w-3.5" aria-hidden /> Sync to Outlook
          </>
        )}
      </Button>
      {sync ? (
        <span className="text-[var(--color-mute)]">Outlook: {calendarSyncLine(sync)}</span>
      ) : (
        <span className="text-[var(--color-mute)]">Not synced to Outlook</span>
      )}
      <CalendarSyncLines hearingId={hearing.id} syncs={otherSyncs} />
    </div>
  );
}

function HearingReminderStrip({
  reminders,
}: {
  reminders: MatterReminderRecord[];
}) {
  if (reminders.length === 0) return null;
  // BUG-032: group reminders sharing the same timestamp + status into a single
  // clearly labeled pill showing all channels ("Email & In-app") with DD-MM-YYYY.
  const ordered = [...reminders].sort((a, b) => {
    const aT = a.scheduled_for ?? "";
    const bT = b.scheduled_for ?? "";
    return aT.localeCompare(bT);
  });
  type GroupedReminder = {
    key: string;
    when: string;
    status: string;
    channels: string[];
    errors: string[];
  };
  const groupedMap = new Map<string, GroupedReminder>();
  for (const r of ordered) {
    const when = r.scheduled_for ? formatLegalDateTime(r.scheduled_for) : "—";
    const key = `${when}|${r.status}`;
    const existing = groupedMap.get(key);
    const channelLabel = r.channel
      ? codeLabel(r.channel, NOTIFICATION_CHANNEL_LABELS)
      : "";
    if (existing) {
      if (channelLabel && !existing.channels.includes(channelLabel)) {
        existing.channels.push(channelLabel);
      }
      if (r.last_error && !existing.errors.includes(r.last_error)) {
        existing.errors.push(r.last_error);
      }
    } else {
      groupedMap.set(key, {
        key,
        when,
        status: r.status,
        channels: channelLabel ? [channelLabel] : [],
        errors: r.last_error ? [r.last_error] : [],
      });
    }
  }
  const grouped = Array.from(groupedMap.values());
  return (
    <div
      className="mt-3 flex flex-wrap items-center gap-2 text-xs"
      data-testid="hearing-reminder-strip"
    >
      <span className="text-[var(--color-mute)]">Reminders:</span>
      {grouped.map((g) => (
        <span
          key={g.key}
          data-testid="hearing-reminder-pill"
          className={
            "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 " +
            (g.status === "delivered"
              ? "border-[var(--color-brand-600)]/30 bg-[var(--color-brand-50,#eef2ff)] text-[var(--color-brand-700)]"
              : g.status === "sent"
                ? "border-[var(--color-line)] bg-[var(--color-bg)] text-[var(--color-ink-2)]"
                : g.status === "queued"
                  ? "border-[var(--color-line)] bg-white text-[var(--color-mute)]"
                  : "border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] text-[var(--color-warn-700)]")
          }
          title={
            `Scheduled for ${g.when}` +
            (g.channels.length ? ` (${g.channels.join(" & ")})` : "") +
            (g.errors.length ? ` — ${g.errors.join("; ")}` : "")
          }
        >
          {g.when}
          {g.channels.length ? ` · ${g.channels.join(" & ")}` : ""}
          {" · "}
          {codeLabel(g.status)}
        </span>
      ))}
    </div>
  );
}

function ValidatedAddCourtOrderDialog({
  matterId,
  triggerLabel = "Add order",
  triggerSize = "sm",
  triggerVariant = "secondary",
}: {
  matterId: string;
  triggerLabel?: string;
  triggerSize?: "sm" | "md" | "lg";
  triggerVariant?: "primary" | "secondary" | "ghost" | "outline";
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [orderDate, setOrderDate] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [orderKind, setOrderKind] = useState<
    "" | "daily_order" | "interim_order" | "stay_order" | "final_judgment" | "other"
  >("");
  const [isInterim, setIsInterim] = useState(false);
  const [stayStatus, setStayStatus] = useState<
    "" | "none" | "granted" | "continued" | "modified" | "vacated" | "unknown"
  >("");
  const [stayUntil, setStayUntil] = useState("");
  const [benchName, setBenchName] = useState("");
  const [judgeNamesRaw, setJudgeNamesRaw] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  function reset() {
    setOrderDate("");
    setTitle("");
    setSummary("");
    setOrderKind("");
    setIsInterim(false);
    setStayStatus("");
    setStayUntil("");
    setBenchName("");
    setJudgeNamesRaw("");
    setFile(null);
    setFormError(null);
  }

  const mutation = useMutation({
    mutationFn: async () => {
      let orderAttachmentId: string | null = null;
      if (file) {
        const attachment = await uploadMatterAttachment({
          matterId,
          file,
          documentType: "order_judgment",
        });
        orderAttachmentId = attachment.id;
      }
      const judgeNames = judgeNamesRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      return createValidatedCourtOrderAndExtract({
        matterId,
        order_date: orderDate,
        title: title.trim(),
        summary: summary.trim(),
        source: file ? "manual_upload" : "manual_remarks",
        order_kind: orderKind || null,
        is_interim_order: isInterim,
        stay_status: stayStatus || null,
        stay_effective_until: stayUntil || null,
        bench_name: benchName.trim() || null,
        judge_names: judgeNames.length > 0 ? judgeNames : null,
        order_attachment_id: orderAttachmentId,
      });
    },
    onSuccess: async () => {
      setOpen(false);
      reset();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] }),
        queryClient.invalidateQueries({ queryKey: ["matters", matterId, "compliance"] }),
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "proceeding-intelligence"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["matters", matterId, "litigation-intelligence-review"],
        }),
      ]);
      toast.success("Court order added.");
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not add court order.");
      setFormError(msg);
      toast.error(msg);
    },
  });

  function validateOrderForm(): string | null {
    const dateErr = validCalendarDateError(orderDate, "Order date", { required: true });
    if (dateErr) return dateErr;
    const titleErr = meaningfulTextError(title, "Title", {
      required: true,
      minLength: 2,
      maxLength: 255,
    });
    if (titleErr) return titleErr;
    const summaryErr = meaningfulTextError(summary, "Summary", {
      required: true,
      minLength: 2,
      maxLength: 4000,
    });
    if (summaryErr) return summaryErr;
    if (benchName.trim()) {
      const benchErr = meaningfulTextError(benchName, "Bench", {
        required: false,
        minLength: 2,
        maxLength: 255,
      });
      if (benchErr) return benchErr;
    }
    const judges = judgeNamesRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const judge of judges) {
      const judgeErr = meaningfulTextError(judge, "Judge name", {
        required: true,
        minLength: 2,
        maxLength: 255,
      });
      if (judgeErr) return judgeErr;
    }
    if (stayUntil.trim()) {
      const stayErr = validCalendarDateError(stayUntil, "Stay effective until", {
        required: false,
      });
      if (stayErr) return stayErr;
    }
    return null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFormError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size={triggerSize}
          variant={triggerVariant}
          data-testid="add-court-order-open"
        >
          <FilePlus className="h-4 w-4" aria-hidden /> {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a court order</DialogTitle>
          <DialogDescription>
            Record an order from a hearing manually. A linked PDF is optional — orders are validated and immediately indexed into Proceeding Intelligence and Compliance Review.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const err = validateOrderForm();
            if (err) {
              setFormError(err);
              return;
            }
            setFormError(null);
            mutation.mutate();
          }}
          data-testid="add-court-order-form"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="order_date">Order date</Label>
              <Input
                id="order_date"
                type="date"
                required
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                data-testid="add-court-order-date"
              />
            </div>
            <div>
              <Label htmlFor="order_kind">Order kind</Label>
              <select
                id="order_kind"
                value={orderKind}
                onChange={(e) => setOrderKind(e.target.value as typeof orderKind)}
                className="block h-9 w-full rounded-md border border-[var(--color-line-2)] bg-white px-2 text-sm"
                data-testid="add-court-order-kind"
              >
                <option value="">Unspecified</option>
                <option value="daily_order">Daily order</option>
                <option value="interim_order">Interim order</option>
                <option value="stay_order">Stay order</option>
                <option value="final_judgment">Final judgment</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>
          <div>
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              required
              minLength={2}
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Stay continued — bail application"
              data-testid="add-court-order-title"
            />
          </div>
          <div>
            <Label htmlFor="summary">Summary</Label>
            <Textarea
              id="summary"
              required
              minLength={2}
              maxLength={4000}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
              placeholder="Brief operative excerpt or remarks the court recorded."
              data-testid="add-court-order-summary"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="bench_name">Bench (optional)</Label>
              <Input
                id="bench_name"
                value={benchName}
                onChange={(e) => setBenchName(e.target.value)}
                placeholder="Division Bench"
                data-testid="add-court-order-bench"
              />
            </div>
            <div>
              <Label htmlFor="judge_names">Judges (optional)</Label>
              <Input
                id="judge_names"
                value={judgeNamesRaw}
                onChange={(e) => setJudgeNamesRaw(e.target.value)}
                placeholder="Comma-separated"
                data-testid="add-court-order-judges"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="is_interim"
              type="checkbox"
              checked={isInterim}
              onChange={(e) => setIsInterim(e.target.checked)}
              data-testid="add-court-order-interim"
            />
            <Label htmlFor="is_interim">Interim order</Label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="stay_status">Stay status</Label>
              <select
                id="stay_status"
                value={stayStatus}
                onChange={(e) => setStayStatus(e.target.value as typeof stayStatus)}
                className="block h-9 w-full rounded-md border border-[var(--color-line-2)] bg-white px-2 text-sm"
                data-testid="add-court-order-stay"
              >
                <option value="">Unspecified</option>
                <option value="none">None</option>
                <option value="granted">Granted</option>
                <option value="continued">Continued</option>
                <option value="modified">Modified</option>
                <option value="vacated">Vacated</option>
                <option value="unknown">Unknown</option>
              </select>
            </div>
            <div>
              <Label htmlFor="stay_until">Stay effective until</Label>
              <Input
                id="stay_until"
                type="date"
                value={stayUntil}
                onChange={(e) => setStayUntil(e.target.value)}
                data-testid="add-court-order-stay-until"
              />
            </div>
          </div>
          <div>
            <Label htmlFor="order_file">Attach order PDF (optional)</Label>
            <input
              id="order_file"
              type="file"
              accept="application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm"
              data-testid="add-court-order-file"
            />
          </div>
          {formError ? (
            <p
              role="alert"
              className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
              data-testid="add-court-order-error"
            >
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="add-court-order-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Adding…
                </>
              ) : (
                "Add order"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
