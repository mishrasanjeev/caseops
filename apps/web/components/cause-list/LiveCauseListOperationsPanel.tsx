"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ExternalLink,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  UserCheck,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { apiErrorMessage } from "@/lib/api/config";
import {
  type CauseListWatchKind,
  fetchCauseListDigestPreview,
  fetchCauseListWatchlist,
  fetchLiveDisplayBoards,
  pollLiveDisplayBoards,
  updateCauseListWatchlist,
} from "@/lib/api/dec22-enhancements";
import { formatLegalDateTime } from "@/lib/dates";
import { externalHref, internalAppHref, safeExternalHttpsUrl } from "@/lib/safe-href";

type PanelTab = "display_boards" | "watchlist" | "channels_digest";

const WATCH_KIND_LABELS: Record<CauseListWatchKind, string> = {
  advocate: "Advocate",
  firm: "Law firm",
  party: "Client / Party",
};

const PROXIMITY_META: Record<
  "on_board" | "approaching" | "waiting" | "passed" | "unknown",
  { label: string; tone: "brand" | "warning" | "neutral" | "success" }
> = {
  on_board: { label: "ON BOARD NOW", tone: "brand" },
  approaching: { label: "Approaching", tone: "warning" },
  waiting: { label: "Waiting", tone: "neutral" },
  passed: { label: "Passed", tone: "neutral" },
  unknown: { label: "Checking", tone: "neutral" },
};

/**
 * Secondary real-time Cause-List Operations panel (placed after Filters & Preview
 * so established desktop controls stay inside the initial viewport):
 * - Phase 4: Live Courtroom Display Board (Delhi HC, NCLAT, NCLT, Telangana HC)
 * - Phase 1: Advocate / Firm Watchlist (catches unlinked / surprise listings)
 * - Phase 1 & 2: Alert Channels Readiness (In-App, Email, WhatsApp, SMS) + Digest Preview
 */
export function LiveCauseListOperationsPanel({
  listingDate,
  onReturnToTop,
}: {
  listingDate: string;
  onReturnToTop?: () => void;
}) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<PanelTab>("display_boards");
  const [autoRefreshBoard, setAutoRefreshBoard] = useState(true);
  const [newWatchKind, setNewWatchKind] = useState<CauseListWatchKind>("advocate");
  const [newWatchTerm, setNewWatchTerm] = useState("");
  const [digestSlot, setDigestSlot] = useState<"auto" | "morning" | "evening">("auto");
  const [digestOpen, setDigestOpen] = useState(false);

  const boardsQuery = useQuery({
    queryKey: ["cause-list", "display-boards", listingDate],
    queryFn: () => fetchLiveDisplayBoards({ listing_date: listingDate }),
    staleTime: 45_000,
    refetchInterval: activeTab === "display_boards" && autoRefreshBoard ? 60_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const pollBoardsMutation = useMutation({
    mutationFn: () => pollLiveDisplayBoards(listingDate),
    onSuccess: async (res) => {
      queryClient.setQueryData(["cause-list", "display-boards", listingDate], res);
      const alertText =
        res.notifications.intents_enqueued > 0
          ? ` ${res.notifications.intents_enqueued} courtroom alert(s) dispatched.`
          : "";
      toast.success(
        `Refreshed ${res.courtrooms.length} courtroom(s) across ${res.portals_checked.length} live board(s).${alertText}`,
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not poll live courtroom display boards."));
    },
  });

  const watchlistQuery = useQuery({
    queryKey: ["cause-list", "watchlist"],
    queryFn: () => fetchCauseListWatchlist(),
    enabled: activeTab === "watchlist",
    retry: false,
  });

  const saveWatchlistMutation = useMutation({
    mutationFn: (items: Array<{ watch_kind: CauseListWatchKind; term: string }>) =>
      updateCauseListWatchlist(items),
    onSuccess: (res) => {
      queryClient.setQueryData(["cause-list", "watchlist"], res);
      setNewWatchTerm("");
      toast.success("Advocate & Firm watchlist saved.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save watchlist."));
    },
  });

  const digestQuery = useQuery({
    queryKey: ["cause-list", "digest-preview", listingDate, digestSlot],
    queryFn: () => fetchCauseListDigestPreview({ listing_date: listingDate, slot: digestSlot }),
    enabled: activeTab === "channels_digest" && digestOpen,
    retry: false,
  });

  const boardData = boardsQuery.data ?? null;
  const watchlistItems = watchlistQuery.data?.items ?? [];
  const watchlistReady = watchlistQuery.isSuccess && !watchlistQuery.isFetching;
  const activeRunningCourts = (boardData?.courtrooms ?? []).filter(
    (c) => c.running_item_number !== null,
  );
  const displayCourtrooms =
    activeRunningCourts.length > 0 ? activeRunningCourts : (boardData?.courtrooms ?? []);

  function handleAddWatchTerm(event: React.FormEvent) {
    event.preventDefault();
    if (!watchlistReady) {
      toast.error("Wait for your existing watchlist to finish loading before editing.");
      return;
    }
    const cleaned = newWatchTerm.trim();
    if (cleaned.length < 3) {
      toast.error("Enter at least 3 characters for an advocate, firm, or party name.");
      return;
    }
    const next = [
      ...watchlistItems.map((i) => ({ watch_kind: i.watch_kind, term: i.term })),
      { watch_kind: newWatchKind, term: cleaned },
    ];
    saveWatchlistMutation.mutate(next);
  }

  function handleRemoveWatchTerm(id: string) {
    if (!watchlistReady) return;
    const next = watchlistItems
      .filter((i) => i.id !== id)
      .map((i) => ({ watch_kind: i.watch_kind, term: i.term }));
    saveWatchlistMutation.mutate(next);
  }

  return (
    <section
      id="live-operations"
      tabIndex={-1}
      aria-label="Live display boards, watchlist, and alert channels"
      data-testid="live-causelist-operations-panel"
      className="scroll-mt-4 focus:outline-none"
    >
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[var(--color-brand-700)]" aria-hidden />
              Live courtroom tracker, watchlist &amp; alerts
            </CardTitle>
            <CardDescription>
              Real-time display boards (10:00–16:59 IST), advocate/firm name watchlist for
              unlinked matters, and instant multi-channel notifications (In-App, Email, WhatsApp &amp;
              SMS).
            </CardDescription>
          </div>
          {onReturnToTop ? (
            <Button type="button" variant="ghost" size="sm" onClick={onReturnToTop}>
              Back to cause list
            </Button>
          ) : null}
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-line-2)] pb-3">
            <Button
              type="button"
              size="sm"
              variant={activeTab === "display_boards" ? "selected" : "outline"}
              aria-pressed={activeTab === "display_boards"}
              data-testid="live-ops-tab-display-boards"
              onClick={() => setActiveTab("display_boards")}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden />
              Live display boards
              {boardData?.matched_matters.length ? (
                <Badge tone="warning">{boardData.matched_matters.length}</Badge>
              ) : null}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === "watchlist" ? "selected" : "outline"}
              aria-pressed={activeTab === "watchlist"}
              data-testid="live-ops-tab-watchlist"
              onClick={() => setActiveTab("watchlist")}
            >
              <UserCheck className="h-3.5 w-3.5" aria-hidden />
              Advocate &amp; firm watchlist
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === "channels_digest" ? "selected" : "outline"}
              aria-pressed={activeTab === "channels_digest"}
              data-testid="live-ops-tab-channels"
              onClick={() => setActiveTab("channels_digest")}
            >
              <Bell className="h-3.5 w-3.5" aria-hidden />
              Alert channels &amp; firm digest
            </Button>
          </div>

          {activeTab === "display_boards" ? (
            <div className="flex flex-col gap-4" data-testid="live-display-boards-section">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                  <span>
                    {boardData
                      ? `Checked ${formatLegalDateTime(boardData.checked_at)} · ${boardData.courtrooms.length} courtrooms observed (${activeRunningCourts.length} active in session)`
                      : boardsQuery.isPending
                        ? "Checking live official court display boards…"
                        : "Live display board snapshot unavailable right now."}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--color-ink-2)]">
                    <input
                      type="checkbox"
                      checked={autoRefreshBoard}
                      onChange={(e) => setAutoRefreshBoard(e.target.checked)}
                      data-testid="display-board-autorefresh-toggle"
                    />
                    Auto-refresh (60s)
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pollBoardsMutation.isPending}
                    onClick={() => pollBoardsMutation.mutate()}
                    data-testid="display-board-poll-btn"
                  >
                    {pollBoardsMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Poll live boards &amp; alert
                  </Button>
                </div>
              </div>

              {boardsQuery.isError ? (
                <QueryErrorState
                  error={boardsQuery.error}
                  title="Could not load live courtroom display boards"
                  onRetry={() => void boardsQuery.refetch()}
                />
              ) : null}

              {!boardsQuery.isError && boardData && boardData.matched_matters.length > 0 ? (
                <div
                  className="rounded-lg border border-[var(--color-brand-200)] bg-[var(--color-brand-50)]/40 p-3"
                  data-testid="display-board-matched-matters"
                >
                  <p className="mb-2 text-xs font-semibold text-[var(--color-ink)]">
                    Your listed matters on live boards ({boardData.matched_matters.length})
                  </p>
                  <div className="grid gap-2 md:grid-cols-2">
                    {boardData.matched_matters.map((m) => {
                      const meta = PROXIMITY_META[m.proximity_status];
                      const matterHref = internalAppHref(
                        `/app/matters/${encodeURIComponent(m.matter_id)}`,
                      );
                      return (
                        <div
                          key={`${m.matter_id}-${m.court_number}`}
                          className="flex items-start justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            {matterHref ? (
                              <Link
                                href={matterHref}
                                className="font-semibold text-[var(--color-brand-700)] hover:underline"
                              >
                                {m.matter_code}
                              </Link>
                            ) : (
                              <span className="font-semibold text-[var(--color-ink)]">
                                {m.matter_code}
                              </span>
                            )}
                            <p className="truncate text-[var(--color-ink-2)]">{m.matter_title}</p>
                            <p className="text-[var(--color-mute)]">
                              {m.court_name} · Court {m.court_number} · Your Item{" "}
                              <span className="font-semibold text-[var(--color-ink)]">
                                {m.listed_item_number}
                              </span>{" "}
                              (Running: {m.running_item_number ?? "Not in session"})
                            </p>
                          </div>
                          <Badge tone={meta.tone}>
                            {m.proximity_status === "approaching" && m.items_away !== null
                              ? `${m.items_away} away`
                              : meta.label}
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : !boardsQuery.isError ? (
                <p className="rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)]/40 px-3 py-2 text-xs text-[var(--color-mute)]">
                  No workspace matters with courtroom &amp; item numbers matched active display
                  boards for {listingDate}. Approaching (≤ 5 items away) and On-Board-Now alerts
                  fire automatically every 5 minutes during 10:00–16:59 IST.
                </p>
              ) : null}

              {!boardsQuery.isError && displayCourtrooms.length > 0 ? (
                <CappedList
                  items={displayCourtrooms}
                  cap={18}
                  noun="courtrooms"
                  testId="display-board-courtrooms-cap"
                >
                  {(visibleCourtrooms) => (
                    <div
                      className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
                      data-testid="display-board-courtrooms-grid"
                    >
                      {visibleCourtrooms.map((room, idx) => {
                        const safeUrl = safeExternalHttpsUrl(room.source_url);
                        const extHref = safeUrl ? externalHref(safeUrl) : null;
                        return (
                          <div
                            key={`${room.portal_key}-${room.bench_name ?? ""}-${room.court_number}-${idx}`}
                            className="flex flex-col justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] p-3 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-[var(--color-ink)]">
                                  {room.court_name}
                                </p>
                                <p className="text-[var(--color-mute)] tabular-nums">
                                  Court {room.court_number}
                                  {room.bench_name ? ` · ${room.bench_name}` : ""}
                                </p>
                              </div>
                              {room.running_item_number ? (
                                <Badge tone="success">Item {room.running_item_number}</Badge>
                              ) : (
                                <Badge tone="neutral">Not in session</Badge>
                              )}
                            </div>
                            <p className="truncate text-[var(--color-ink-2)]">
                              {room.running_case_number ||
                                room.running_case_title ||
                                (room.session_status === "pass_over"
                                  ? "Pass over"
                                  : "Awaiting courtroom session")}
                            </p>
                            {extHref ? (
                              <a
                                href={extHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex w-fit items-center gap-1 text-[var(--color-brand-700)] hover:underline"
                              >
                                Official board <ExternalLink className="h-3 w-3" aria-hidden />
                              </a>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CappedList>
              ) : null}
            </div>
          ) : null}

          {activeTab === "watchlist" ? (
            <div className="flex flex-col gap-3" data-testid="causelist-watchlist-section">
              <p className="text-xs text-[var(--color-mute)]">
                Add advocate names, law firm names, or key client names. When an official cause
                list mentions a watched name for a case not yet linked to a Matter, CaseOps flags
                it as &ldquo;Needs review&rdquo; and alerts your firm immediately.
              </p>
              {watchlistQuery.isError ? (
                <QueryErrorState
                  error={watchlistQuery.error}
                  title="Could not load your watchlist"
                  onRetry={() => void watchlistQuery.refetch()}
                />
              ) : null}
              <form
                onSubmit={handleAddWatchTerm}
                className="flex flex-wrap items-end gap-2"
              >
                <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-ink-2)]">
                  Category
                  <select
                    value={newWatchKind}
                    onChange={(e) => setNewWatchKind(e.target.value as CauseListWatchKind)}
                    className="h-9 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 text-sm text-[var(--color-ink)]"
                    data-testid="watchlist-kind-select"
                  >
                    <option value="advocate">Advocate</option>
                    <option value="firm">Law firm</option>
                    <option value="party">Client / Party</option>
                  </select>
                </label>
                <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-xs font-medium text-[var(--color-ink-2)]">
                  Name to watch
                  <Input
                    value={newWatchTerm}
                    onChange={(e) => setNewWatchTerm(e.target.value)}
                    placeholder="e.g. Adv. Sanjeev Mishra, Apex Legal LLP"
                    data-testid="watchlist-term-input"
                  />
                </label>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!watchlistReady || saveWatchlistMutation.isPending}
                  data-testid="watchlist-add-btn"
                >
                  {saveWatchlistMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Add to watchlist
                </Button>
              </form>

              {watchlistQuery.isError ? null : watchlistQuery.isPending ? (
                <p className="text-xs text-[var(--color-mute)]">Loading watchlist…</p>
              ) : watchlistItems.length === 0 ? (
                <p
                  className="rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)]/40 px-3 py-2 text-xs text-[var(--color-mute)]"
                  data-testid="watchlist-empty"
                >
                  No watchlist names configured yet.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-md border border-[var(--color-line)]">
                  {watchlistItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">{WATCH_KIND_LABELS[item.watch_kind]}</Badge>
                        <span className="font-medium text-[var(--color-ink)]">{item.term}</span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!watchlistReady || saveWatchlistMutation.isPending}
                        onClick={() => handleRemoveWatchTerm(item.id)}
                        aria-label={`Remove ${item.term}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {activeTab === "channels_digest" ? (
            <div className="flex flex-col gap-4" data-testid="causelist-channels-digest-section">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3 text-xs">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                      <Bell className="h-3.5 w-3.5 text-[var(--color-brand-700)]" aria-hidden />
                      In-App Real-Time
                    </span>
                    <Badge tone="success">Live (30s)</Badge>
                  </div>
                  <p className="text-[var(--color-mute)]">
                    Topbar bell auto-refreshes every 30s with live toasts for newly listed,
                    shifted, removed, approaching, and on-board matters.
                  </p>
                </div>
                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3 text-xs">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                      <Mail className="h-3.5 w-3.5 text-[var(--color-brand-700)]" aria-hidden />
                      Instant Email &amp; Digest
                    </span>
                    <Badge tone="success">Active</Badge>
                  </div>
                  <p className="text-[var(--color-mute)]">
                    Instant SendGrid alerts with public courtroom coordinates plus consolidated
                    Morning (07:30 IST) &amp; Evening (20:30 IST) Firm Board digests.
                  </p>
                </div>
                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3 text-xs">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                      <MessageSquare
                        className="h-3.5 w-3.5 text-[var(--color-brand-700)]"
                        aria-hidden
                      />
                      WhatsApp &amp; SMS
                    </span>
                    <Badge tone="brand">Opt-In</Badge>
                  </div>
                  <p className="mb-2 text-[var(--color-mute)]">
                    4-variable courtroom alerts (Matter, Date/Status, Item #, Courtroom). Verify
                    your mobile number and grant consent to receive alerts on WhatsApp or SMS.
                  </p>
                  <Link
                    href="/app/notification-preferences"
                    className="font-medium text-[var(--color-brand-700)] hover:underline"
                    data-testid="causelist-phone-optin-link"
                  >
                    Configure WhatsApp &amp; SMS preferences →
                  </Link>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[var(--color-ink)]">
                      Twice-daily Firm Cause-List Board email preview
                    </p>
                    <p className="text-xs text-[var(--color-mute)]">
                      Inspect the exact grouped court board dispatched at 07:30 IST &amp; 20:30 IST.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={digestSlot}
                      onChange={(e) =>
                        setDigestSlot(e.target.value as "auto" | "morning" | "evening")
                      }
                      aria-label="Digest slot"
                      className="h-8 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)]"
                    >
                      <option value="auto">Auto window</option>
                      <option value="morning">Morning final board (07:30 IST)</option>
                      <option value="evening">Evening next-day board (20:30 IST)</option>
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDigestOpen(true);
                        if (digestOpen) void digestQuery.refetch();
                      }}
                      data-testid="preview-digest-btn"
                    >
                      {digestQuery.isFetching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Mail className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Preview firm board email
                    </Button>
                  </div>
                </div>

                {digestOpen && digestQuery.isError ? (
                  <div className="mt-3">
                    <QueryErrorState
                      error={digestQuery.error}
                      title="Could not load firm board email preview"
                      onRetry={() => void digestQuery.refetch()}
                    />
                  </div>
                ) : digestOpen && digestQuery.data ? (
                  <div
                    className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] p-3 text-xs"
                    data-testid="digest-preview-output"
                  >
                    <p className="font-semibold text-[var(--color-ink)]">
                      Subject: {digestQuery.data.subject}
                    </p>
                    <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap font-sans tabular-nums text-xs text-[var(--color-ink-2)]">
                      {digestQuery.data.plain_text_body}
                    </pre>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
