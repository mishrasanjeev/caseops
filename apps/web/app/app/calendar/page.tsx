"use client";

// Phase B / J08 / M08 / US-022 / US-023 / FT-042-043 — unified calendar.
//
// Slice 1 (shipped 2026-04-23): month grid + tenant-scoped event feed
// across hearings + tasks + matter_deadlines.
// Slice 2b (this file): adds Week + Day views and an authenticated .ics export.
// ENH-017 / US-064 / FT-097-098: Year view, URL view/date state, full legend.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Inbox,
  Info,
  Mail,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { OAuthCallbackNotice } from "@/components/app/OAuthCallbackNotice";
import { ScheduleViews } from "@/components/app/ScheduleViews";
import { CappedList } from "@/components/ui/CappedList";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { pageTitleClass } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  extractEmailInvitationCandidates,
  fetchCalendarEvents,
  fetchCalendarSummary,
  fetchCalendarSyncStatus,
  fetchGmailMailboxStatus,
  importRecentGmailMessages,
  listCalendarConnections,
  listCalendarDateSuggestions,
  listEmailInvitationCandidates,
  previewCalendarSync,
  reviewEmailInvitationCandidate,
  revokeCalendarConnection,
  revokeGmailMailboxConnection,
  startGmailMailboxConnection,
  startGmailWatch,
  startGoogleCalendarConnection,
  startOutlookCalendarConnection,
  syncGoogleCalendarVisibleRange,
  syncOutlookVisibleRange,
} from "@/lib/api/endpoints";
import type {
  CalendarDaySummary,
  CalendarEventDisplayType,
  CalendarEventRecord,
  CalendarQuickView,
  CalendarSyncPreviewResponse,
} from "@/lib/api/schemas";
import type { EmailInvitationCandidateRecord } from "@/lib/api/endpoints";
import { API_BASE_URL } from "@/lib/api/config";
import { useCapability } from "@/lib/capabilities";
import {
  DISPLAY_META,
  DISPLAY_ORDER,
  MONTH_NAMES,
  WEEKDAY_LABELS,
  buildMonthGrid,
  describeDayCounts,
  displayTypeForEvent,
  isoDate,
  parseIsoDate,
  yearQuarters,
} from "@/lib/calendar/display";
import { cn } from "@/lib/cn";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { safeExternalHttpsUrl } from "@/lib/safe-href";

import { AgendaView } from "./AgendaView";
import { AvailabilityDialog, DailyBriefingDialog } from "./BriefingAndAvailabilityPanel";
import {
  CalendarFilterBar,
  EMPTY_CALENDAR_FILTERS,
  matchesCalendarShowGroup,
  type CalendarFilterState,
} from "./CalendarFilterBar";
import { DateSuggestionsPanel } from "./DateSuggestionsPanel";
import { EventDetailSidePanel } from "./EventDetailSidePanel";
import {
  CalendarEventChip,
  DayTimeGridView,
  WeekTimeGridView,
  type CalendarHoursMode,
} from "./TimeGridViews";
import { YearView } from "./YearView";

const VIEW_MODES = ["month", "week", "day", "agenda", "year"] as const;
type ViewMode = (typeof VIEW_MODES)[number];

function parseViewMode(value: string | null): ViewMode {
  return VIEW_MODES.find((mode) => mode === value) ?? "month";
}

// Provider sync accepts at most 92 days; the Year view never offers a
// whole-year range that the API refuses.
const YEAR_RANGE_ACTION_REASON =
  "Sync covers up to 92 days. Switch to Month, Week or Day to sync that range.";

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function startOfWeekMonday(d: Date): Date {
  // Indian court week is Mon-Fri so Monday-first matches user mental model.
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offsetToMonday = (out.getDay() + 6) % 7;
  out.setDate(out.getDate() - offsetToMonday);
  return out;
}

function addDays(d: Date, days: number): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  out.setDate(out.getDate() + days);
  return out;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const formatted = formatLegalDateTime(value);
  return formatted === "—" ? value : formatted;
}

function candidateStatusLabel(status: EmailInvitationCandidateRecord["status"]): string {
  switch (status) {
    case "needs_review":
      return "Review required";
    case "approved_created":
      return "Created";
    case "rejected":
      return "Rejected";
    case "duplicate_skipped":
      return "Duplicate skipped";
    default:
      return status;
  }
}

// What is missing is a server setting, which a lawyer cannot act on and need
// not read by name (rule R2). The names are shown to an admin on
// Admin > Integrations; this page says only that setup is not finished.
const SETUP_NOT_FINISHED = {
  outlook: "Outlook setup is not finished. A workspace admin can see what is missing under Admin, Integrations.",
  google: "Google Calendar setup is not finished. A workspace admin can see what is missing under Admin, Integrations.",
  gmail: "Gmail setup is not finished. A workspace admin can see what is missing under Admin, Integrations.",
} as const;
// Shown with or without the Gmail line above, so it stands on its own.
const GMAIL_IMPORT_NOT_SET_UP =
  "Automatic Gmail import is not set up yet. A workspace admin can see what is missing under Admin, Integrations.";

export default function CalendarPage() {
  // View and date live in the URL (?view=year&date=2026-01-15) so a reload
  // or a shared link restores what the lawyer was looking at.
  const searchParams = useSearchParams();
  const [view, setView] = useState<ViewMode>(() => parseViewMode(searchParams.get("view")));
  const [cursor, setCursor] = useState<Date>(() => parseIsoDate(searchParams.get("date")) ?? new Date());
  const [hoursMode, setHoursMode] = useState<CalendarHoursMode>("business");
  const [filters, setFilters] = useState<CalendarFilterState>(EMPTY_CALENDAR_FILTERS);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventRecord | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const [pendingRangeSync, setPendingRangeSync] = useState<{
    provider: "outlook" | "google_calendar";
    preview: CalendarSyncPreviewResponse | null;
  } | null>(null);
  const cursorKey = isoDate(cursor);
  const urlStateTouched = useRef(false);
  // A Year-view click replaces the grid the lawyer scrolled through; move
  // focus (and the viewport) to the opened month or day so it is never
  // rendered off-screen with focus lost on the removed button.
  const viewRegionRef = useRef<HTMLDivElement>(null);
  const focusViewAfterOpen = useRef(false);
  useEffect(() => {
    if (!focusViewAfterOpen.current) return;
    focusViewAfterOpen.current = false;
    viewRegionRef.current?.scrollIntoView?.({ block: "start" });
    viewRegionRef.current?.focus({ preventScroll: true });
  }, [view, cursorKey]);
  useEffect(() => {
    // Leave a bare /app/calendar visit alone until the lawyer changes something.
    if (!urlStateTouched.current) {
      urlStateTouched.current = true;
      return;
    }
    const url = new URL(window.location.href);
    if (url.searchParams.get("view") === view && url.searchParams.get("date") === cursorKey) return;
    url.searchParams.set("view", view);
    url.searchParams.set("date", cursorKey);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [view, cursorKey]);
  // Adopt a URL change made while the page stays mounted (the sidebar's bare
  // /app/calendar link). Read the live URL rather than searchParams, which can
  // lag behind this page's own replaceState, so a stale echo never undoes a
  // newer click. Declared after the writer so a same-commit write lands first.
  const searchKey = searchParams.toString();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlView = parseViewMode(params.get("view"));
    const urlDate = parseIsoDate(params.get("date")) ?? new Date();
    setView((current) => (current === urlView ? current : urlView));
    setCursor((current) => (isoDate(current) === isoDate(urlDate) ? current : urlDate));
  }, [searchKey]);
  const [outlookMessage, setOutlookMessage] = useState<string | null>(null);
  // Aishwarya 2026-12-03 sweep: revoking a provider connection asks first.
  const [revoking, setRevoking] = useState<{ kind: "outlook" | "google" | "gmail"; connectionId: string } | null>(null);
  const [googleMessage, setGoogleMessage] = useState<string | null>(null);
  const [gmailMessage, setGmailMessage] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const canSyncCalendar = useCapability("calendar:sync");

  const todayDate = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  // Compute the [from, to] range for the current view or active quick view.
  const { rangeFrom, rangeTo, label } = useMemo(() => {
    if (view === "year") {
      const year = cursor.getFullYear();
      return { rangeFrom: new Date(year, 0, 1), rangeTo: new Date(year, 11, 31), label: String(year) };
    }
    if (filters.quickView === "today") {
      return {
        rangeFrom: todayDate,
        rangeTo: todayDate,
        label: `Today (${formatLegalDate(isoDate(todayDate))})`,
      };
    }
    if (filters.quickView === "upcoming_7") {
      const end = addDays(todayDate, 7);
      return {
        rangeFrom: todayDate,
        rangeTo: end,
        label: `Upcoming 7 days (${formatLegalDate(isoDate(todayDate))} – ${formatLegalDate(isoDate(end))})`,
      };
    }
    if (filters.quickView === "upcoming_30") {
      const end = addDays(todayDate, 30);
      return {
        rangeFrom: todayDate,
        rangeTo: end,
        label: `Upcoming 30 days (${formatLegalDate(isoDate(todayDate))} – ${formatLegalDate(isoDate(end))})`,
      };
    }
    if (filters.quickView === "overdue") {
      const start = addDays(todayDate, -90);
      return {
        rangeFrom: start,
        rangeTo: todayDate,
        label: "Overdue (past 90 days)",
      };
    }
    if (filters.quickView === "completed") {
      const start = addDays(todayDate, -60);
      const end = addDays(todayDate, 30);
      return {
        rangeFrom: start,
        rangeTo: end,
        label: "Completed items",
      };
    }
    if (view === "agenda") {
      const start = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
      const end = addDays(start, 29);
      return {
        rangeFrom: start,
        rangeTo: end,
        label: `${formatLegalDate(isoDate(start))} – ${formatLegalDate(isoDate(end))}`,
      };
    }
    if (view === "month") {
      const monthStart = startOfMonth(cursor);
      const grid = buildMonthGrid(monthStart);
      return {
        rangeFrom: grid[0],
        rangeTo: grid[grid.length - 1],
        label: `${MONTH_NAMES[monthStart.getMonth()]} ${monthStart.getFullYear()}`,
      };
    }
    if (view === "week") {
      const weekStart = startOfWeekMonday(cursor);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      const sameMonth = weekStart.getMonth() === weekEnd.getMonth();
      const labelText = sameMonth
        ? `${weekStart.getDate()}–${weekEnd.getDate()} ${MONTH_NAMES[weekEnd.getMonth()]} ${weekEnd.getFullYear()}`
        : `${weekStart.getDate()} ${MONTH_NAMES[weekStart.getMonth()].slice(0, 3)} – ${weekEnd.getDate()} ${MONTH_NAMES[weekEnd.getMonth()].slice(0, 3)} ${weekEnd.getFullYear()}`;
      return { rangeFrom: weekStart, rangeTo: weekEnd, label: labelText };
    }
    // day
    const day = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
    return {
      rangeFrom: day,
      rangeTo: day,
      label: `${WEEKDAY_LABELS[(day.getDay() + 6) % 7]}, ${day.getDate()} ${MONTH_NAMES[day.getMonth()]} ${day.getFullYear()}`,
    };
  }, [view, cursor, filters.quickView, todayDate]);

  const isYear = view === "year";
  const serverNeedsCompleted =
    filters.quickView === "completed" ||
    filters.status === "completed" ||
    filters.status === "all" ||
    filters.status === "cancelled";
  const query = useQuery({
    queryKey: [
      "calendar",
      view,
      isoDate(rangeFrom),
      isoDate(rangeTo),
      filters.quickView ?? "",
      filters.status,
      serverNeedsCompleted,
    ],
    queryFn: () => {
      const params: Parameters<typeof fetchCalendarEvents>[0] = {
        from: isoDate(rangeFrom),
        to: isoDate(rangeTo),
      };
      if (filters.quickView) params.quickView = filters.quickView;
      if (filters.status) params.status = filters.status;
      if (serverNeedsCompleted) params.includeCompleted = true;
      return fetchCalendarEvents(params);
    },
    // The event list is capped at 92 days; the Year view reads counts only.
    enabled: !isYear,
  });
  const summaryQuery = useQuery({
    queryKey: ["calendar", "summary", isoDate(rangeFrom), isoDate(rangeTo)],
    queryFn: () =>
      fetchCalendarSummary({ from: isoDate(rangeFrom), to: isoDate(rangeTo) }),
    enabled: isYear,
  });
  const activeQuery = isYear ? summaryQuery : query;
  // Honor the 2-in-flight concurrent read budget on mount:
  // Wave 1: active calendar range (1 read)
  // Wave 2: sync status + connections (2 reads)
  // Wave 3: gmail status + email candidates (2 reads)
  // Wave 4: unified legal date suggestions (1 read, strictly after Wave 3)
  const [primaryCalendarSettled, setPrimaryCalendarSettled] = useState(false);
  if (!primaryCalendarSettled && activeQuery.isFetched) {
    setPrimaryCalendarSettled(true);
  }
  const daysByDate = useMemo(() => {
    const map = new Map<string, CalendarDaySummary>();
    for (const day of summaryQuery.data?.days ?? []) map.set(day.occurs_on, day);
    return map;
  }, [summaryQuery.data]);
  const syncStatusQuery = useQuery({
    queryKey: ["calendar", "sync-status"],
    queryFn: fetchCalendarSyncStatus,
    enabled: primaryCalendarSettled,
  });
  const connectionsQuery = useQuery({
    queryKey: ["calendar", "connections"],
    queryFn: listCalendarConnections,
    enabled: primaryCalendarSettled,
  });
  const [statusQueriesSettled, setStatusQueriesSettled] = useState(false);
  if (
    !statusQueriesSettled &&
    primaryCalendarSettled &&
    syncStatusQuery.isFetched &&
    connectionsQuery.isFetched
  ) {
    setStatusQueriesSettled(true);
  }
  const gmailStatusQuery = useQuery({
    queryKey: ["mailbox", "gmail", "status"],
    queryFn: fetchGmailMailboxStatus,
    enabled: statusQueriesSettled,
  });
  const emailCandidatesQuery = useQuery({
    queryKey: ["calendar", "email-invitation-candidates"],
    queryFn: () => listEmailInvitationCandidates({ limit: 20 }),
    enabled: statusQueriesSettled,
  });
  const [wave3Settled, setWave3Settled] = useState(false);
  if (
    !wave3Settled &&
    statusQueriesSettled &&
    gmailStatusQuery.isFetched &&
    emailCandidatesQuery.isFetched
  ) {
    setWave3Settled(true);
  }
  const dateSuggestionsQuery = useQuery({
    queryKey: ["calendar", "date-suggestions"],
    queryFn: () => listCalendarDateSuggestions({ status: "review_required", limit: 50 }),
    enabled: wave3Settled && !isYear && typeof listCalendarDateSuggestions === "function",
  });
  const extractCandidatesMutation = useMutation({
    mutationFn: () => extractEmailInvitationCandidates({ limit: 50 }),
    onSuccess: (result) => {
      setOutlookMessage(
        `Reviewed ${result.examined_count} imported emails; ${result.created_count} candidates added and ${result.duplicate_count} duplicates skipped.`,
      );
      void queryClient.invalidateQueries({
        queryKey: ["calendar", "email-invitation-candidates"],
      });
      void queryClient.invalidateQueries({ queryKey: ["calendar", "date-suggestions"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
    },
    onError: (error) => setOutlookMessage(String(error)),
  });
  const reviewCandidateMutation = useMutation({
    mutationFn: reviewEmailInvitationCandidate,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["calendar"] });
    },
    onError: (error) => setOutlookMessage(String(error)),
  });
  const startOutlookMutation = useMutation({
    mutationFn: startOutlookCalendarConnection,
    onSuccess: (result) => {
      const safeUrl = safeExternalHttpsUrl(result.auth_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
        return;
      }
      setOutlookMessage(
        result.unavailable_reason ?? "Outlook calendar sync is unavailable.",
      );
    },
    onError: (error) => setOutlookMessage(String(error)),
  });
  const startGoogleMutation = useMutation({
    mutationFn: startGoogleCalendarConnection,
    onSuccess: (result) => {
      const safeUrl = safeExternalHttpsUrl(result.auth_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
        return;
      }
      setGoogleMessage(
        result.unavailable_reason ?? "Google Calendar sync is unavailable.",
      );
    },
    onError: (error) => setGoogleMessage(String(error)),
  });
  const revokeOutlookMutation = useMutation({
    mutationFn: revokeCalendarConnection,
    onSuccess: () => {
      setOutlookMessage("Outlook connection revoked.");
      void queryClient.invalidateQueries({ queryKey: ["calendar", "connections"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
    },
  });
  const revokeGoogleMutation = useMutation({
    mutationFn: revokeCalendarConnection,
    onSuccess: () => {
      setGoogleMessage("Google Calendar connection revoked.");
      void queryClient.invalidateQueries({ queryKey: ["calendar", "connections"] });
      void queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
    },
  });
  const startGmailMutation = useMutation({
    mutationFn: startGmailMailboxConnection,
    onSuccess: (result) => {
      const safeUrl = safeExternalHttpsUrl(result.auth_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
        return;
      }
      setGmailMessage(result.unavailable_reason ?? "Gmail sync is unavailable.");
    },
    onError: (error) => setGmailMessage(String(error)),
  });
  const importGmailMutation = useMutation({
    mutationFn: () => importRecentGmailMessages({ limit: 25 }),
    onSuccess: (result) => {
      setGmailMessage(
        `Imported ${result.summary.imported}, unmatched ${result.summary.unmatched}, duplicates ${result.summary.duplicate}, attachment candidates ${result.summary.attachment_candidates}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["mailbox", "gmail", "status"] });
      void queryClient.invalidateQueries({
        queryKey: ["calendar", "email-invitation-candidates"],
      });
    },
    onError: (error) => setGmailMessage(String(error)),
  });
  const startGmailWatchMutation = useMutation({
    mutationFn: startGmailWatch,
    onSuccess: (result) => {
      setGmailMessage(
        result.watch_started
          ? "Gmail webhook watch started."
          : "Automatic Gmail import could not start: Gmail setup is not finished on this server.",
      );
      void queryClient.invalidateQueries({ queryKey: ["mailbox", "gmail", "status"] });
    },
    onError: (error) => setGmailMessage(String(error)),
  });
  const revokeGmailMutation = useMutation({
    mutationFn: revokeGmailMailboxConnection,
    onSuccess: () => {
      setGmailMessage("Gmail connection revoked.");
      void queryClient.invalidateQueries({ queryKey: ["mailbox", "gmail", "status"] });
    },
  });

  // BUG-039 (Hari 2026-05-09) — bounded manual bulk sync of the
  // currently-rendered date window to Outlook. Posts the same `from`
  // / `to` dates the events query uses; relies on the backend's
  // 92-day guard + tenant + visibility filters. The button is only
  // rendered for users with `calendar:sync` AND a connected Outlook
  // account (see button branch below); it is not the durable
  // automation track — that remains blocked pending provider approval.
  const syncRangeMutation = useMutation({
    mutationFn: () =>
      syncOutlookVisibleRange({
        from: isoDate(rangeFrom),
        to: isoDate(rangeTo),
      }),
    onSuccess: (result) => {
      const summary = `Synced ${result.created} new, ${result.updated} updated, ${result.failed} failed, ${result.skipped} skipped (${result.examined} examined).`;
      setOutlookMessage(summary);
      void queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
    },
    onError: (error) => setOutlookMessage(String(error)),
  });
  const syncGoogleRangeMutation = useMutation({
    mutationFn: () =>
      syncGoogleCalendarVisibleRange({
        from: isoDate(rangeFrom),
        to: isoDate(rangeTo),
      }),
    onSuccess: (result) => {
      const summary = `Synced ${result.created} new, ${result.updated} updated, ${result.failed} failed, ${result.skipped} skipped (${result.examined} examined).`;
      setGoogleMessage(summary);
      void queryClient.invalidateQueries({ queryKey: ["calendar", "sync-status"] });
    },
    onError: (error) => setGoogleMessage(String(error)),
  });

  const rawEvents = query.data?.events ?? [];
  const assigneeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of rawEvents) {
      if (e.assignee_membership_id && e.assignee_name) {
        map.set(e.assignee_membership_id, e.assignee_name);
      }
    }
    return Array.from(map.entries())
      .map(([id, labelText]) => ({ id, label: labelText }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [rawEvents]);

  const courtOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of rawEvents) {
      if (e.court_label) set.add(e.court_label);
    }
    return Array.from(set).sort();
  }, [rawEvents]);

  const filteredEvents = useMemo(() => {
    let items = rawEvents;
    if (filters.showGroup !== "all") {
      items = items.filter((e) => matchesCalendarShowGroup(displayTypeForEvent(e), filters.showGroup));
    }
    if (filters.displayType) {
      items = items.filter((e) => displayTypeForEvent(e) === filters.displayType);
    }
    if (filters.matterOrClient.trim()) {
      const needle = filters.matterOrClient.trim().toLowerCase();
      items = items.filter(
        (e) =>
          e.matter_code.toLowerCase().includes(needle) ||
          e.matter_title.toLowerCase().includes(needle) ||
          (e.client_name ?? "").toLowerCase().includes(needle) ||
          e.title.toLowerCase().includes(needle),
      );
    }
    if (filters.court.trim()) {
      const needle = filters.court.trim().toLowerCase();
      items = items.filter(
        (e) =>
          (e.court_label ?? "").toLowerCase().includes(needle) ||
          (e.court_identity ?? "").toLowerCase().includes(needle) ||
          (e.detail ?? "").toLowerCase().includes(needle),
      );
    }
    if (filters.assigneeId) {
      if (filters.assigneeId === "__unassigned__") {
        items = items.filter((e) => !e.assignee_membership_id);
      } else {
        items = items.filter((e) => e.assignee_membership_id === filters.assigneeId);
      }
    }
    if (filters.priority) {
      items = items.filter((e) => (e.priority ?? "").toLowerCase() === filters.priority);
    }
    return items;
  }, [rawEvents, filters]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventRecord[]>();
    for (const e of filteredEvents) {
      const list = map.get(e.occurs_on) ?? [];
      list.push(e);
      map.set(e.occurs_on, list);
    }
    return map;
  }, [filteredEvents]);

  const requestRangeSyncConfirmation = async (provider: "outlook" | "google_calendar") => {
    let preview: CalendarSyncPreviewResponse | null = null;
    if (typeof previewCalendarSync === "function") {
      try {
        preview = await previewCalendarSync({
          provider,
          from: isoDate(rangeFrom),
          to: isoDate(rangeTo),
          operation: "upsert",
        });
      } catch {
        preview = null;
      }
    }
    setPendingRangeSync({ provider, preview });
  };

  const handleSelectQuickView = (quickView: CalendarQuickView | null) => {
    setFilters((prev) => ({ ...prev, quickView }));
    if (quickView !== null && view !== "agenda") {
      setView("agenda");
    }
  };

  const today = new Date();
  const todayKey = isoDate(today);
  const syncStatus = syncStatusQuery.data;
  const durableAutomation = syncStatus?.capabilities.durable_automation;
  const durableAutomationLabel =
    syncStatusQuery.isPending
      ? "Checking status"
      : syncStatusQuery.isError || !durableAutomation
      ? "Status unavailable"
      : durableAutomation === "caseops_to_outlook_hearings_ready"
      ? "CaseOps-to-Outlook hearing sync ready"
      : "Pending provider approval";
  const providerConfigs = syncStatus?.provider_config ?? [];
  const outlookProviderConfig =
    providerConfigs.find((item) => item.provider === "outlook") ?? null;
  const googleProviderConfig =
    providerConfigs.find((item) => item.provider === "google_calendar") ?? null;
  const missingConfigNames = outlookProviderConfig?.missing_config_names ?? [];
  const googleMissingConfigNames =
    googleProviderConfig?.missing_config_names ?? [];
  const googleConfigured = syncStatusQuery.isSuccess && (googleProviderConfig?.configured ?? false);
  const calendarConnections =
    syncStatus?.connections ?? connectionsQuery.data?.connections ?? [];
  const outlookConnections = calendarConnections.filter(
    (connection) => connection.provider === "outlook",
  );
  const googleConnections = calendarConnections.filter(
    (connection) => connection.provider === "google_calendar",
  );
  const gmailStatus = gmailStatusQuery.data;
  const connectedGmailConnection =
    gmailStatus?.connections.find((connection) => connection.status === "connected") ??
    null;
  const gmailConfigured = gmailStatusQuery.isSuccess && (gmailStatus?.configured ?? false);
  const gmailWebhookConfigured = gmailStatusQuery.isSuccess && (gmailStatus?.webhook_configured ?? false);
  const gmailMissingConfigNames =
    gmailStatus?.missing_config_names ?? [];
  const connectedOutlookConnection =
    outlookConnections.find((connection) => connection.status === "connected") ?? null;
  const connectedGoogleConnection =
    googleConnections.find((connection) => connection.status === "connected") ?? null;
  const conflictSummary = syncStatus?.conflict_summary ?? null;
  const conflictCandidates = syncStatus?.conflict_candidates ?? [];
  const emailCandidates = emailCandidatesQuery.data?.candidates ?? [];
  const pendingEmailCandidateCount = emailCandidatesQuery.data?.pending_count ?? 0;
  const duplicateEmailCandidateCount = emailCandidatesQuery.data?.duplicate_count ?? 0;

  const navigate = (delta: 1 | -1) => {
    if (filters.quickView) {
      setFilters((prev) => ({ ...prev, quickView: null }));
    }
    setCursor((c) => {
      if (view === "year" || view === "month") {
        // Step whole months and clamp the day (31 Jan -> 28 Feb, 31 Oct ->
        // 30 Nov) so Next never skips a month and the URL date stays valid.
        const target = new Date(c.getFullYear(), c.getMonth() + (view === "year" ? delta * 12 : delta), 1);
        const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
        return new Date(target.getFullYear(), target.getMonth(), Math.min(c.getDate(), lastDay));
      }
      const next = new Date(c);
      if (view === "week") next.setDate(c.getDate() + delta * 7);
      else if (view === "agenda") next.setDate(c.getDate() + delta * 30);
      else next.setDate(c.getDate() + delta);
      return next;
    });
  };

  const icsHref = `${API_BASE_URL}/api/calendar/events.ics?from=${isoDate(rangeFrom)}&to=${isoDate(rangeTo)}`;
  const VIEW_TAB_LABELS: Record<ViewMode, string> = {
    agenda: "Agenda",
    week: "Week",
    month: "Month",
    day: "Day",
    year: "Year",
  };

  return (
    <div className="flex flex-col gap-5">
      <OAuthCallbackNotice area="calendar" />
      {/* Below 768 px the switcher sits close to the title and the title's
          one-line description is left out, so the Year view still opens with
          January on the first screen of a phone (ENH-017). */}
      <div className="-mb-3 md:mb-0">
        <ScheduleViews current="calendar" />
      </div>
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-3">
        <div>
          <h1 className={pageTitleClass}>
            Calendar
          </h1>
          <p className="mt-1 hidden text-xs text-[var(--color-mute)] md:block">
            Hearings, tasks, deadlines, renewals, and client instructions across your matters.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Primary views: Agenda / Week / Month, with Day and Year beside them. */}
          <div
            className="inline-flex items-center rounded-md border border-[var(--color-line-2)] bg-white p-0.5"
            role="tablist"
            aria-label="Calendar view"
          >
            {(["agenda", "week", "month"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => {
                  if (v !== "agenda" && filters.quickView) {
                    setFilters((prev) => ({ ...prev, quickView: null }));
                  }
                  setView(v);
                }}
                data-testid={`calendar-view-${v}`}
                className={cn(
                  "h-7 px-2.5 text-xs font-medium",
                  view === v
                    ? "rounded-sm bg-[var(--color-ink)] text-white"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]",
                )}
              >
                {VIEW_TAB_LABELS[v]}
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-[var(--color-line-2)]" aria-hidden />
            {(["day", "year"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => {
                  if (filters.quickView) {
                    setFilters((prev) => ({ ...prev, quickView: null }));
                  }
                  setView(v);
                }}
                data-testid={`calendar-view-${v}`}
                className={cn(
                  "h-7 px-2.5 text-xs font-medium",
                  view === v
                    ? "rounded-sm bg-[var(--color-ink)] text-white"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]",
                )}
              >
                {VIEW_TAB_LABELS[v]}
              </button>
            ))}
          </div>
          {/* Single date navigation control */}
          <div
            className="inline-flex items-center rounded-md border border-[var(--color-line-2)] bg-white"
            role="group"
            aria-label="Date navigation"
            data-testid="calendar-date-control"
          >
            <Tooltip label="Previous">
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-l-md text-[var(--color-mute)] hover:bg-[var(--color-line-1)] hover:text-[var(--color-ink)]"
                data-testid="calendar-prev-month"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
            </Tooltip>
            <div
              className="min-w-[10.5rem] px-2 text-center text-sm font-medium tabular-nums text-[var(--color-ink)]"
              data-testid="calendar-month-label"
            >
              {label}
            </div>
            <Tooltip label="Next">
              <button
                type="button"
                onClick={() => navigate(1)}
                className="inline-flex h-8 w-8 items-center justify-center text-[var(--color-mute)] hover:bg-[var(--color-line-1)] hover:text-[var(--color-ink)]"
                data-testid="calendar-next-month"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </Tooltip>
            <span className="h-5 w-px bg-[var(--color-line-2)]" aria-hidden />
            <button
              type="button"
              onClick={() => {
                if (filters.quickView) setFilters((prev) => ({ ...prev, quickView: null }));
                setCursor(new Date());
              }}
              className="inline-flex h-8 items-center rounded-r-md px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
              data-testid="calendar-today"
            >
              Today
            </button>
          </div>
          {/* iCal export: authenticated visible-range download. */}
          {isYear ? (
            <>
              <button
                type="button"
                aria-expanded={legendOpen}
                aria-controls="calendar-legend-panel"
                onClick={() => setLegendOpen((open) => !open)}
                data-testid="calendar-legend-toggle"
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium",
                  legendOpen
                    ? "border-[var(--color-ink)] bg-[var(--color-line-1)] text-[var(--color-ink)]"
                    : "border-[var(--color-line-2)] bg-white text-[var(--color-ink-2)] hover:bg-[var(--color-line-1)]",
                )}
              >
                <Info className="h-3.5 w-3.5" aria-hidden />
                Legend
              </button>
              <div
                className="inline-flex flex-wrap items-center gap-1"
                role="group"
                aria-label={`Export ${label} as .ics, one quarter per file`}
                aria-describedby="calendar-year-export-note"
                data-testid="calendar-ics-quarters"
              >
                <Download className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                {yearQuarters(cursor.getFullYear()).map((quarter) => (
                  <a
                    key={quarter.label}
                    href={`${API_BASE_URL}/api/calendar/events.ics?from=${quarter.from}&to=${quarter.to}`}
                    className="inline-flex h-8 items-center rounded-md border border-[var(--color-line-2)] px-2.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
                    data-testid={`calendar-ics-${quarter.label.toLowerCase()}`}
                    download={`caseops-calendar-${cursor.getFullYear()}-${quarter.label.toLowerCase()}.ics`}
                    aria-label={`Export ${quarter.label} ${cursor.getFullYear()} (${quarter.from} to ${quarter.to}) as .ics`}
                  >
                    {quarter.label}
                  </a>
                ))}
              </div>
            </>
          ) : (
            <a
              href={icsHref}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
              data-testid="calendar-ics-download"
              download="caseops-calendar.ics"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              Export .ics
            </a>
          )}
        </div>
        {isYear ? (
          <p
            id="calendar-year-export-note"
            className="w-full text-xs text-[var(--color-mute)]"
            data-testid="calendar-year-export-note"
          >
            Exports are limited to 92 days, so a year downloads as four quarterly .ics files.
          </p>
        ) : null}
      </header>

      {/* Show category switcher, Legend toggle, filters, daily briefing, and availability controls.
          Hidden in Year view so January remains immediately above the fold on 375px phones. */}
      {!isYear ? (
        <CalendarFilterBar
          filters={filters}
          onChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
          onSelectQuickView={handleSelectQuickView}
          onReset={() => setFilters(EMPTY_CALENDAR_FILTERS)}
          assigneeOptions={assigneeOptions}
          courtOptions={courtOptions}
          legendOpen={legendOpen}
          onToggleLegend={() => setLegendOpen((open) => !open)}
          onOpenBriefing={() => setBriefingOpen(true)}
          onOpenAvailability={() => setAvailabilityOpen(true)}
        />
      ) : null}

      {/* Legend (folded in behind Legend toggle to keep the schedule first) */}
      {legendOpen ? (
        <div
          id="calendar-legend-panel"
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-[var(--color-line-2)] bg-white px-3 py-2 text-xs text-[var(--color-mute)]"
          role="list"
          aria-label="Calendar legend"
          data-testid="calendar-legend"
        >
          {DISPLAY_ORDER.map((displayType) => {
            const meta = DISPLAY_META[displayType];
            const Icon = meta.icon;
            return (
              <span
                key={displayType}
                role="listitem"
                className="inline-flex items-center gap-1.5"
                data-testid={`calendar-legend-${displayType}`}
              >
                <span className={cn("h-2 w-2 rounded-full", meta.dot)} data-legend-dot={displayType} />
                <Icon className="h-3.5 w-3.5" aria-hidden />
                <span>{meta.label}</span>
              </span>
            );
          })}
        </div>
      ) : null}

      {activeQuery.isError ? (
        <div data-testid="calendar-load-error">
          <QueryErrorState
            title={isYear ? `Could not load the ${label} summary` : "Could not load calendar"}
            error={activeQuery.error}
            onRetry={() => activeQuery.refetch()}
          />
        </div>
      ) : null}

      {/* BUG-019 (Ram 2026-04-26): when the tenant has zero events
          across the visible window the per-cell "No events" hints
          read as broken UI. Render an explicit, actionable banner
          ABOVE the grid so a fresh tenant understands the calendar
          will populate from hearings + tasks + deadlines on its
          matters. The grid still renders below so the user sees the
          date layout immediately and confirms the calendar is alive. */}
      {!activeQuery.isPending && !activeQuery.isError
        && (isYear ? summaryQuery.data?.total === 0 : filteredEvents.length === 0) ? (
        <div
          className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-3 text-sm text-[var(--color-ink-2)]"
          data-testid="calendar-empty-state"
        >
          <div className="font-medium text-[var(--color-ink)]">
            {/* Name the window, so an empty day opened from Year view
                never reads as an empty calendar. */}
            No open hearings, tasks or deadlines{" "}
            {view === "day" ? `on ${label}` : view === "week" ? `in the week of ${label}` : `in ${label}`}
          </div>
          <div className="text-xs text-[var(--color-mute)]">
            Hearings, tasks and deadlines recorded on your matters appear here.
          </div>
          {/* One link. There were two, both to Matters. */}
          <div className="flex flex-wrap gap-3">
            <Link
              href="/app/matters"
              data-testid="calendar-empty-cta-open-matters"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-brand-700)] underline-offset-4 hover:underline"
            >
              Open Matters
              <ChevronRight className="h-3 w-3" aria-hidden />
            </Link>
          </div>
        </div>
      ) : null}

      <div
        ref={viewRegionRef}
        tabIndex={-1}
        aria-label={`Calendar, ${label}`}
        className="min-w-0 scroll-mt-4 focus:outline-none"
        data-testid="calendar-view-region"
      >
      {isYear ? (
        summaryQuery.isError ? null : (
          <YearView
            year={cursor.getFullYear()}
            daysByDate={daysByDate}
            isPending={summaryQuery.isPending}
            todayKey={todayKey}
            onOpenDay={(day) => {
              focusViewAfterOpen.current = true;
              setCursor(day);
              setView("day");
            }}
            onOpenMonth={(monthStart) => {
              focusViewAfterOpen.current = true;
              setCursor(monthStart);
              setView("month");
            }}
          />
        )
      ) : view === "agenda" ? (
        <AgendaView
          events={filteredEvents}
          isPending={query.isPending}
          todayKey={todayKey}
          onSelectEvent={setSelectedEvent}
        />
      ) : view === "month" ? (
        <MonthView
          monthStart={startOfMonth(cursor)}
          eventsByDay={eventsByDay}
          isPending={query.isPending}
          todayKey={todayKey}
          onSelectEvent={setSelectedEvent}
        />
      ) : view === "week" ? (
        <WeekTimeGridView
          weekStart={startOfWeekMonday(cursor)}
          eventsByDay={eventsByDay}
          isPending={query.isPending}
          todayKey={todayKey}
          hoursMode={hoursMode}
          onHoursModeChange={setHoursMode}
          onSelectEvent={setSelectedEvent}
        />
      ) : (
        <DayTimeGridView
          day={cursor}
          eventsByDay={eventsByDay}
          isPending={query.isPending}
          todayKey={todayKey}
          hoursMode={hoursMode}
          onHoursModeChange={setHoursMode}
          onSelectEvent={setSelectedEvent}
        />
      )}
      </div>

      {!isYear ? (
        <DateSuggestionsPanel
          suggestions={dateSuggestionsQuery.data?.suggestions ?? []}
          reviewRequiredCount={dateSuggestionsQuery.data?.review_required_count ?? 0}
          isPending={dateSuggestionsQuery.isPending}
          canReview={canSyncCalendar}
        />
      ) : null}

      {syncStatusQuery.isError ? (
        <div data-testid="calendar-readiness-error">
          <QueryErrorState
            title="Could not load Calendar connection status"
            error={new Error("Current provider readiness could not be verified.")}
            onRetry={() => syncStatusQuery.refetch()}
          />
        </div>
      ) : null}
      {connectionsQuery.isError ? (
        <div data-testid="calendar-outlook-readiness-error">
          <QueryErrorState
            title="Could not load Outlook connection status"
            error={new Error("Current Outlook connection status could not be verified.")}
            onRetry={() => connectionsQuery.refetch()}
          />
        </div>
      ) : null}
      {gmailStatusQuery.isError ? (
        <div data-testid="calendar-gmail-readiness-error">
          <QueryErrorState
            title="Could not load Gmail connection status"
            error={new Error("Current Gmail readiness could not be verified.")}
            onRetry={() => gmailStatusQuery.refetch()}
          />
        </div>
      ) : null}

      <section
        className="rounded-lg border border-[var(--color-line-2)] bg-white px-4 py-3"
        data-testid="calendar-outlook-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
              <CalendarCheck className="h-4 w-4" aria-hidden />
              Outlook calendar
            </div>
            <div className="mt-1 text-xs text-[var(--color-mute)]">
              {connectionsQuery.isPending ? (
                "Checking connection..."
              ) : connectionsQuery.isError ? (
                "Outlook connection status is unavailable."
              ) : connectionsQuery.data?.provider_available === false ? (
                "Outlook is not set up on this server yet."
              ) : connectedOutlookConnection ? (
                <>
                  Connected as{" "}
                  {connectedOutlookConnection.display_email ?? "Outlook account"}
                  {connectedOutlookConnection.last_sync_at
                    ? ` · Last sync ${formatDateTime(
                        connectedOutlookConnection.last_sync_at,
                      )}`
                    : ""}
                </>
              ) : (
                "Manual hearing sync is available after an Outlook connection is added."
              )}
            </div>
            <div className="mt-1 text-xs text-[var(--color-mute)]">
              Durable provider automation: {durableAutomationLabel}.
              {syncStatusQuery.data?.syncs.find((s) => s.sync_status === "failed")?.last_error
                ? ` Latest error: ${
                    syncStatusQuery.data.syncs.find((s) => s.sync_status === "failed")
                      ?.last_error
                  }`
                : ""}
            </div>
            {outlookMessage ? (
              <div className="mt-1 text-xs text-[var(--color-warning-700,#8a5a00)]">
                {outlookMessage}
              </div>
            ) : null}
            {syncStatus ? (
              <div
                className="mt-3 grid gap-2 text-xs text-[var(--color-ink-2)] sm:grid-cols-2 lg:grid-cols-4"
                data-testid="calendar-sync-status-panel"
              >
                <div>
                  <div className="font-medium text-[var(--color-ink)]">Sync mode</div>
                  <div>Manual visible-range sync</div>
                </div>
                <div>
                  <div className="font-medium text-[var(--color-ink)]">Durable sync</div>
                  <div>{durableAutomationLabel}</div>
                </div>
                <div>
                  <div className="font-medium text-[var(--color-ink)]">Reminder delivery</div>
                  <div>
                    {syncStatus.notification_delivery === "wtd_5_3_foundation_available"
                      ? "Durable foundation available"
                      : syncStatus.notification_delivery}
                  </div>
                </div>
                <div>
                  <div className="font-medium text-[var(--color-ink)]">Email invitations</div>
                  <div>
                    {syncStatus.capabilities.email_invitation_candidates ===
                    "review_queue_available"
                      ? "Review queue available"
                      : "Review queue pending"}
                  </div>
                </div>
              </div>
            ) : null}
            {missingConfigNames.length > 0 ? (
              <div
                className="mt-2 text-xs text-[var(--color-mute)]"
                data-testid="calendar-provider-config-status"
              >
                {SETUP_NOT_FINISHED.outlook}
              </div>
            ) : null}
            {conflictSummary ? (
              <div
                className="mt-3 text-xs text-[var(--color-ink-2)]"
                data-testid="calendar-conflict-status"
              >
                <div className="font-medium text-[var(--color-ink)]">
                  Conflict review:{" "}
                  {conflictSummary.has_conflicts
                    ? `${conflictSummary.candidate_count} candidate${
                        conflictSummary.candidate_count === 1 ? "" : "s"
                      }`
                    : "no candidates"}
                </div>
                {conflictSummary.changed_event_detection ===
                "unsupported_no_provider_snapshot" ? (
                  <div className="text-[var(--color-mute)]">
                    Changed title/time detection needs provider snapshots and is not
                    automated here.
                  </div>
                ) : null}
                {conflictCandidates.length > 0 ? (
                  <CappedList
                    items={conflictCandidates}
                    cap={3}
                    noun="candidates"
                    testId="calendar-conflict-candidates-cap"
                    className="mt-1"
                  >
                    {(visibleConflicts) => (
                  <ul className="mt-1 space-y-1">
                    {visibleConflicts.map((candidate) => (
                      <li key={candidate.id}>
                        {candidate.duplicate_count} CaseOps items reference Outlook
                        event {candidate.provider_event_id}; review before another
                        manual sync.
                      </li>
                    ))}
                  </ul>
                    )}
                  </CappedList>
                ) : null}
              </div>
            ) : null}
            <div
              className="mt-4 border-t border-[var(--color-line-2)] pt-3 text-xs text-[var(--color-ink-2)]"
              data-testid="calendar-email-candidates-panel"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[var(--color-ink)]">
                    Email invitation candidates
                  </div>
                  <div className="text-[var(--color-mute)]">
                    Review imported email candidates before creating internal
                    CaseOps calendar items. External provider sync is not used.
                  </div>
                </div>
                {canSyncCalendar ? (
                  <button
                    type="button"
                    onClick={() => extractCandidatesMutation.mutate()}
                    disabled={extractCandidatesMutation.isPending}
                    className="inline-flex h-8 items-center rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-email-candidates-extract"
                  >
                    {extractCandidatesMutation.isPending
                      ? "Scanning..."
                      : "Scan imported emails"}
                  </button>
                ) : null}
              </div>
              <div className="mt-2 text-[var(--color-mute)]">
                {emailCandidatesQuery.isPending
                  ? "Loading candidates..."
                  : `${pendingEmailCandidateCount} needs review, ${duplicateEmailCandidateCount} duplicate skipped.`}
              </div>
              {emailCandidates.length > 0 ? (
                // The page asks for 20 candidates, earliest detected start first.
                <CappedList
                  items={emailCandidates}
                  cap={4}
                  noun="candidates"
                  serverLimit={20}
                  limitNote="Only the 20 earliest candidates are loaded."
                  testId="calendar-email-candidates-cap"
                  className="mt-1"
                >
                  {(visibleCandidates) => (
                <ul className="mt-2 divide-y divide-[var(--color-line-2)]">
                  {visibleCandidates.map((candidate) => (
                    <li key={candidate.id} className="py-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--color-ink)]">
                            {candidate.detected_title}
                          </div>
                          <div className="text-[var(--color-mute)]">
                            {candidate.matter_code} ·{" "}
                            {formatDateTime(candidate.detected_start_at)}
                            {candidate.detected_location
                              ? ` · ${candidate.detected_location}`
                              : ""}
                          </div>
                          <div className="mt-1">
                            {candidateStatusLabel(candidate.status)} ·{" "}
                            {candidate.confidence_band} confidence
                          </div>
                          {candidate.source_preview ? (
                            <div className="mt-1 text-[var(--color-mute)]">
                              {candidate.source_preview}
                            </div>
                          ) : null}
                        </div>
                        {candidate.status === "needs_review" && canSyncCalendar ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                reviewCandidateMutation.mutate({
                                  candidateId: candidate.id,
                                  action: "approve",
                                })
                              }
                              disabled={reviewCandidateMutation.isPending}
                              className="inline-flex h-7 items-center rounded-md bg-[var(--color-ink)] px-2.5 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                              data-testid={`calendar-email-candidate-approve-${candidate.id}`}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                reviewCandidateMutation.mutate({
                                  candidateId: candidate.id,
                                  action: "reject",
                                })
                              }
                              disabled={reviewCandidateMutation.isPending}
                              className="inline-flex h-7 items-center rounded-md border border-[var(--color-line-2)] px-2.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
                              data-testid={`calendar-email-candidate-reject-${candidate.id}`}
                            >
                              Reject
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                  )}
                </CappedList>
              ) : !emailCandidatesQuery.isPending ? (
                <div className="mt-2 text-[var(--color-mute)]">
                  No imported email invitation candidates are waiting.
                </div>
              ) : null}
            </div>
          </div>
          {canSyncCalendar ? (
            <div className="flex items-center gap-2">
              {connectedOutlookConnection ? (
                <>
                  <button
                    type="button"
                    onClick={() => void requestRangeSyncConfirmation("outlook")}
                    disabled={isYear || syncRangeMutation.isPending || !connectionsQuery.isSuccess || connectionsQuery.data?.provider_available !== true || !syncStatusQuery.isSuccess}
                    aria-describedby={isYear ? "calendar-outlook-sync-year-reason" : undefined}
                    className="inline-flex h-8 items-center rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-outlook-sync-range"
                    aria-label={`Sync visible range ${label} to Outlook`}
                  >
                    {syncRangeMutation.isPending
                      ? "Syncing…"
                      : "Sync visible range to Outlook"}
                  </button>
                  {isYear ? (
                    <span id="calendar-outlook-sync-year-reason" className="text-xs text-[var(--color-mute)]">
                      {YEAR_RANGE_ACTION_REASON}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setRevoking({ kind: "outlook", connectionId: connectedOutlookConnection.id });
                    }}
                    disabled={revokeOutlookMutation.isPending}
                    className="inline-flex h-8 items-center rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-outlook-revoke"
                  >
                    Revoke
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => startOutlookMutation.mutate()}
                  disabled={
                    startOutlookMutation.isPending ||
                    !connectionsQuery.isSuccess ||
                    connectionsQuery.data?.provider_available !== true
                  }
                  className="inline-flex h-8 items-center rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  data-testid="calendar-outlook-connect"
                >
                  Connect Outlook
                </button>
              )}
            </div>
          ) : null}
        </div>
      </section>

      <section
        className="rounded-lg border border-[var(--color-line-2)] bg-white px-4 py-3"
        data-testid="calendar-google-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
              <CalendarDays className="h-4 w-4" aria-hidden />
              Google Calendar
            </div>
            <div className="mt-1 text-xs text-[var(--color-mute)]">
              {syncStatusQuery.isPending ? (
                "Checking Google Calendar readiness..."
              ) : syncStatusQuery.isError || !googleProviderConfig ? (
                "Google Calendar readiness is unavailable."
              ) : !googleConfigured ? (
                "Google Calendar is not set up on this server yet. You can still download the calendar file once and import it."
              ) : connectedGoogleConnection ? (
                <>
                  Connected as{" "}
                  {connectedGoogleConnection.display_email ?? "Google account"}
                  {connectedGoogleConnection.last_sync_at
                    ? ` · Last sync ${formatDateTime(
                        connectedGoogleConnection.last_sync_at,
                      )}`
                    : ""}
                </>
              ) : (
                "Manual hearing, task, and deadline sync is available after a Google Calendar connection is added."
              )}
            </div>
            {syncStatusQuery.isSuccess && googleMissingConfigNames.length > 0 ? (
              <div
                className="mt-1 text-xs text-[var(--color-mute)]"
                data-testid="calendar-google-provider-config-status"
              >
                {SETUP_NOT_FINISHED.google}
              </div>
            ) : null}
            {googleMessage ? (
              <div className="mt-1 text-xs text-[var(--color-warning-700,#8a5a00)]">
                {googleMessage}
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isYear ? (
              <span className="text-xs text-[var(--color-mute)]" data-testid="calendar-google-ics-year-note">
                Download the year one quarter at a time with Q1 to Q4 above.
              </span>
            ) : (
              <a
                href={icsHref}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
                data-testid="calendar-google-ics-download"
                download="caseops-calendar.ics"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                Download .ics
              </a>
            )}
            <Link
              href="/app/admin/integrations"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)]"
              data-testid="calendar-google-integrations-link"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              Integration status
            </Link>
            {canSyncCalendar ? (
              connectedGoogleConnection ? (
                <>
                  <button
                    type="button"
                    onClick={() => void requestRangeSyncConfirmation("google_calendar")}
                    disabled={isYear || syncGoogleRangeMutation.isPending || !googleConfigured}
                    aria-describedby={isYear ? "calendar-google-sync-year-reason" : undefined}
                    className="inline-flex h-8 items-center rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-google-sync-range"
                    aria-label={`Sync visible range ${label} to Google Calendar`}
                  >
                    {syncGoogleRangeMutation.isPending
                      ? "Syncing..."
                      : "Sync visible range to Google"}
                  </button>
                  {isYear ? (
                    <span id="calendar-google-sync-year-reason" className="text-xs text-[var(--color-mute)]">
                      {YEAR_RANGE_ACTION_REASON}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setRevoking({ kind: "google", connectionId: connectedGoogleConnection.id });
                    }}
                    disabled={revokeGoogleMutation.isPending}
                    className="inline-flex h-8 items-center rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-google-revoke"
                  >
                    Revoke
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => startGoogleMutation.mutate()}
                  disabled={startGoogleMutation.isPending || !googleConfigured}
                  className="inline-flex h-8 items-center rounded-md bg-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-mute)] enabled:bg-[var(--color-ink)] enabled:text-white enabled:hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  data-testid="calendar-google-connect"
                >
                  Connect Google
                </button>
              )
            ) : null}
          </div>
        </div>
      </section>

      <section
        className="rounded-lg border border-[var(--color-line-2)] bg-white px-4 py-3"
        data-testid="calendar-gmail-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
              <Mail className="h-4 w-4" aria-hidden />
              Gmail mailbox
            </div>
            <div className="mt-1 text-xs text-[var(--color-mute)]">
              {gmailStatusQuery.isPending ? (
                "Checking Gmail readiness..."
              ) : gmailStatusQuery.isError ? (
                "Gmail readiness is unavailable."
              ) : !gmailConfigured ? (
                "Gmail is not set up on this server yet. Messages imported by hand are still listed."
              ) : connectedGmailConnection ? (
                <>
                  Connected as {connectedGmailConnection.display_email ?? "Gmail account"}
                  {connectedGmailConnection.last_import_at
                    ? ` · Last import ${formatDateTime(
                        connectedGmailConnection.last_import_at,
                      )}`
                    : ""}
                  {connectedGmailConnection.watch_expires_at
                    ? ` · Watch expires ${formatDateTime(
                        connectedGmailConnection.watch_expires_at,
                      )}`
                    : ""}
                </>
              ) : (
                "Connect Gmail to import message metadata into the review-first mailbox queue."
              )}
            </div>
            {gmailStatusQuery.isSuccess && gmailMissingConfigNames.length > 0 ? (
              <div
                className="mt-1 text-xs text-[var(--color-mute)]"
                data-testid="calendar-gmail-provider-config-status"
              >
                {SETUP_NOT_FINISHED.gmail}
              </div>
            ) : null}
            {gmailStatusQuery.isSuccess && !gmailWebhookConfigured ? (
              <div
                className="mt-1 text-xs text-[var(--color-mute)]"
                data-testid="calendar-gmail-webhook-config-status"
              >
                {GMAIL_IMPORT_NOT_SET_UP}
              </div>
            ) : null}
            {gmailMessage ? (
              <div className="mt-1 text-xs text-[var(--color-warning-700,#8a5a00)]">
                {gmailMessage}
              </div>
            ) : null}
          </div>
          {canSyncCalendar ? (
            <div className="flex flex-wrap items-center gap-2">
              {connectedGmailConnection ? (
                <>
                  <button
                    type="button"
                    onClick={() => importGmailMutation.mutate()}
                    disabled={importGmailMutation.isPending || !gmailConfigured}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 text-xs font-medium text-white hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-gmail-import"
                  >
                    <Inbox className="h-3.5 w-3.5" aria-hidden />
                    {importGmailMutation.isPending ? "Importing..." : "Import Gmail"}
                  </button>
                  <button
                    type="button"
                    onClick={() => startGmailWatchMutation.mutate()}
                    disabled={
                      startGmailWatchMutation.isPending || !gmailWebhookConfigured
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-gmail-watch"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                    {startGmailWatchMutation.isPending ? "Starting..." : "Start watch"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRevoking({ kind: "gmail", connectionId: connectedGmailConnection.id })}
                    disabled={revokeGmailMutation.isPending}
                    className="inline-flex h-8 items-center rounded-md border border-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-line-1)] disabled:text-[var(--color-disabled-text)]"
                    data-testid="calendar-gmail-revoke"
                  >
                    Revoke
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => startGmailMutation.mutate()}
                  disabled={startGmailMutation.isPending || !gmailConfigured}
                  className="inline-flex h-8 items-center rounded-md bg-[var(--color-line-2)] px-3 text-xs font-medium text-[var(--color-mute)] enabled:bg-[var(--color-ink)] enabled:text-white enabled:hover:bg-[var(--color-ink-2)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  data-testid="calendar-gmail-connect"
                >
                  Connect Gmail
                </button>
              )}
            </div>
          ) : null}
        </div>
      </section>
      {revoking ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRevoking(null);
          }}
          title={`Revoke the ${REVOKE_COPY[revoking.kind].provider} connection?`}
          description={REVOKE_COPY[revoking.kind].consequence}
          confirmLabel="Revoke connection"
          pendingLabel="Revoking…"
          onConfirm={() =>
            revoking.kind === "gmail"
              ? revokeGmailMutation.mutateAsync(revoking.connectionId)
              : revoking.kind === "outlook"
                ? revokeOutlookMutation.mutateAsync(revoking.connectionId)
                : revokeGoogleMutation.mutateAsync(revoking.connectionId)
          }
          errorFallback="Could not revoke the connection."
          testId="calendar-revoke-dialog"
        />
      ) : null}
      {pendingRangeSync ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingRangeSync(null);
          }}
          title={`Confirm sync to ${
            pendingRangeSync.provider === "outlook" ? "Outlook calendar" : "Google Calendar"
          }?`}
          description={
            pendingRangeSync.preview
              ? `Visible range ${label}: ${pendingRangeSync.preview.create_count} new event${
                  pendingRangeSync.preview.create_count === 1 ? "" : "s"
                } to create, ${pendingRangeSync.preview.update_count} to update${
                  pendingRangeSync.preview.skip_count > 0
                    ? `, and ${pendingRangeSync.preview.skip_count} skipped`
                    : ""
                }. Nothing is written to your external calendar until you confirm.${
                  pendingRangeSync.preview.summary ? ` ${pendingRangeSync.preview.summary}` : ""
                }`
              : `Sync CaseOps calendar items in ${label} to your connected ${
                  pendingRangeSync.provider === "outlook" ? "Outlook calendar" : "Google Calendar"
                }. Nothing is written until you confirm.`
          }
          confirmLabel={
            pendingRangeSync.provider === "outlook"
              ? "Confirm sync to Outlook"
              : "Confirm sync to Google Calendar"
          }
          pendingLabel="Syncing…"
          onConfirm={async () => {
            if (pendingRangeSync.provider === "outlook") {
              await syncRangeMutation.mutateAsync();
            } else {
              await syncGoogleRangeMutation.mutateAsync();
            }
          }}
          errorFallback="Could not sync events to the external calendar."
          testId="calendar-external-sync-confirm-dialog"
        />
      ) : null}
      <EventDetailSidePanel
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
      />
      <DailyBriefingDialog
        open={briefingOpen}
        onOpenChange={setBriefingOpen}
        onSelectEvent={(ev) => setSelectedEvent(ev)}
      />
      <AvailabilityDialog
        open={availabilityOpen}
        onOpenChange={setAvailabilityOpen}
        initialDate={cursorKey}
      />
    </div>
  );
}

const REVOKE_COPY = {
  outlook: {
    provider: "Outlook calendar",
    consequence:
      "Hearings stop syncing to Outlook, and CaseOps removes the hearing events it added to your Outlook calendar. Connecting again needs a new Microsoft sign-in.",
  },
  google: {
    provider: "Google Calendar",
    consequence:
      "Hearings stop syncing to Google Calendar, and CaseOps removes the hearing events it added to your Google calendar. Connecting again needs a new Google sign-in.",
  },
  gmail: {
    provider: "Gmail",
    consequence:
      "CaseOps stops importing email and invitations from this mailbox. Messages already imported stay. Connecting again needs a new Google sign-in.",
  },
} as const;
// --- views ----------------------------------------------------------

function MonthView({
  monthStart,
  eventsByDay,
  isPending,
  todayKey,
  onSelectEvent,
}: {
  monthStart: Date;
  eventsByDay: Map<string, CalendarEventRecord[]>;
  isPending: boolean;
  todayKey: string;
  onSelectEvent: (event: CalendarEventRecord) => void;
}) {
  const [openDayKey, setOpenDayKey] = useState<string | null>(null);
  const [openOverflowKey, setOpenOverflowKey] = useState<string | null>(null);
  const grid = buildMonthGrid(monthStart);
  const handlePickFromModal = (event: CalendarEventRecord) => {
    setOpenDayKey(null);
    setOpenOverflowKey(null);
    onSelectEvent(event);
  };
  return (
    <div className="overflow-hidden rounded-lg border border-[var(--color-line-2)]">
      <div className="grid grid-cols-7 border-b border-[var(--color-line-2)] bg-[var(--color-line-1)] text-xs font-semibold text-[var(--color-mute)]">
        {WEEKDAY_LABELS.map((w) => (
          <div key={w} className="px-3 py-2">{w}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 grid-rows-6">
        {grid.map((d, idx) => {
          const key = isoDate(d);
          const inMonth = d.getMonth() === monthStart.getMonth();
          const isToday = key === todayKey;
          const events = eventsByDay.get(key) ?? [];
          const showCount = events.slice(0, 3);
          const overflow = events.length - showCount.length;
          const byType: Partial<Record<CalendarEventDisplayType, number>> = {};
          for (const event of events) {
            const type = displayTypeForEvent(event);
            byType[type] = (byType[type] ?? 0) + 1;
          }
          return (
            <div
              key={`${idx}-${key}`}
              data-testid={`calendar-month-day-${key}`}
              className={cn(
                "min-h-[7rem] min-w-0 border-b border-r border-[var(--color-line-2)] p-1 sm:p-2",
                !inMonth && "bg-[var(--color-line-1)]/40",
                isToday && "bg-[var(--color-brand-50)]",
                idx % 7 === 6 && "border-r-0",
                idx >= 35 && "border-b-0",
              )}
            >
              <Dialog
                open={openDayKey === key}
                onOpenChange={(open) => setOpenDayKey(open ? key : null)}
              >
                <DialogTrigger asChild>
                  <button
                    type="button"
                    disabled={isPending || events.length === 0}
                    aria-label={`View all events on ${key}`}
                    aria-describedby={!isPending && events.length > 0 ? `calendar-month-count-${key}` : undefined}
                    title={`View all events on ${key}`}
                    className={cn(
                      // Phones: the button spans the cell and carries per-type
                      // dots with a count, because chip text clipped to a few
                      // pixels names nothing. Wider screens keep the chips.
                      "mb-1 flex min-h-11 w-full flex-col items-center gap-0.5 pt-1 text-xs font-medium enabled:hover:bg-[var(--color-line-1)] focus-visible:outline focus-visible:outline-2 sm:inline-flex sm:h-7 sm:min-h-0 sm:w-7 sm:justify-center sm:pt-0 sm:text-xs",
                      inMonth
                        ? isToday ? "text-[var(--color-brand-700)]" : "text-[var(--color-ink)]"
                        : "text-[var(--color-mute)]",
                    )}
                  >
                    <span>{d.getDate()}</span>
                    {!isPending && events.length > 0 ? (
                      <span
                        id={`calendar-month-count-${key}`}
                        className="flex max-w-full flex-wrap items-center justify-center gap-0.5 sm:hidden"
                        data-testid={`calendar-month-count-${key}`}
                        data-total={events.length}
                      >
                        <span className="sr-only">{describeDayCounts(d, byType)}</span>
                        {DISPLAY_ORDER.filter((type) => (byType[type] ?? 0) > 0).slice(0, 4).map((type) => (
                          <span
                            key={type}
                            aria-hidden
                            className={cn("h-1.5 w-1.5 rounded-full", DISPLAY_META[type].dot)}
                            data-display-type={type}
                          />
                        ))}
                        <span aria-hidden className="text-xs leading-none text-[var(--color-ink-2)]">
                          {events.length}
                        </span>
                      </span>
                    ) : null}
                  </button>
                </DialogTrigger>
                <DialogContent>
                  <DialogTitle>Events on {key}</DialogTitle>
                  <DialogDescription>{events.length} events</DialogDescription>
                  <ul className="flex min-w-0 flex-col gap-2">
                    {events.map((event) => (
                      <li key={event.id}>
                        <CalendarEventChip
                          event={event}
                          expanded
                          onSelectEvent={handlePickFromModal}
                        />
                      </li>
                    ))}
                  </ul>
                </DialogContent>
              </Dialog>
              <div className="flex flex-col gap-1">
                {isPending ? (
                  <Skeleton className="h-4 w-full" />
                ) : (
                  <div className="hidden flex-col gap-1 sm:flex">
                    {showCount.map((event) => (
                      <CalendarEventChip
                        key={event.id}
                        event={event}
                        onSelectEvent={onSelectEvent}
                      />
                    ))}
                  </div>
                )}
                {!isPending && overflow > 0 ? (
                  <Dialog
                    open={openOverflowKey === key}
                    onOpenChange={(open) => setOpenOverflowKey(open ? key : null)}
                  >
                    <DialogTrigger asChild>
                      <button
                        type="button"
                        aria-label={`Show ${overflow} more events on ${key}`}
                        className="min-h-8 w-full break-words text-left text-xs text-[var(--color-ink-2)] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2"
                      >
                        +{overflow} more
                      </button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogTitle>More events on {key}</DialogTitle>
                      <DialogDescription>{overflow} additional events</DialogDescription>
                      <ul className="flex min-w-0 flex-col gap-2">
                        {events.slice(showCount.length).map((event) => (
                          <li key={event.id}>
                            <CalendarEventChip
                              event={event}
                              expanded
                              onSelectEvent={handlePickFromModal}
                            />
                          </li>
                        ))}
                      </ul>
                    </DialogContent>
                  </Dialog>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
