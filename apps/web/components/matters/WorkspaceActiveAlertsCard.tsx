"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  ExternalLink,
  Loader2,
  RotateCcw,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { fetchBlobWithTimeout } from "@/lib/api/client";
import { API_BASE_URL, apiErrorMessage } from "@/lib/api/config";
import {
  createWorkspaceAlertPartyRule,
  deleteWorkspaceAlertPartyRule,
  fetchWorkspaceAlertPartyRules,
  performWorkspaceAlertAction,
  type WorkspaceAlertPartyRuleRecord,
} from "@/lib/api/dec22-enhancements";
import {
  fetchWorkspaceActiveAlerts,
  type WorkspaceActiveAlert,
  type WorkspaceActiveAlertsFilter,
} from "@/lib/api/endpoints";
import { formatLegalDateTime } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import { fileNameFromDisposition, safeDownloadName, saveBlob } from "@/lib/download";
import { meaningfulTextError } from "@/lib/field-validation";
import { externalHref, internalAppHref, safeExternalHttpsUrl } from "@/lib/safe-href";

const ALERT_TYPE_LABEL: Record<WorkspaceActiveAlert["alert_type"], string> = {
  new_order: "New order",
  hearing_update: "Hearing update",
  related_matter: "Related matter",
  court_update: "Court update",
  hearing_suggestion: "Hearing date suggested",
  status_changed: "Status changed",
  cause_list_update: "Cause list update",
  new_notice: "New notice",
  new_related_case: "New related case",
};

const SOURCE_LABEL: Record<WorkspaceActiveAlert["source"], string> = {
  ecourts: "eCourts",
  workspace: "Workspace",
  court_order: "Court order",
  official_cause_list: "Official cause list",
};

function isInternalApiSourcePath(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed.startsWith("/api/") && !trimmed.startsWith("//");
}

/**
 * Active Alerts Centre on Home (MOM-003 & ENH-002).
 *
 * Surfaces strictly updates connected to actor-visible workspace matters (eCourts updates,
 * new orders, status changes, official cause-list listings, pending hearing suggestions, and
 * related matters) with full-dataset search/filters, offset pagination ("Load more alerts"),
 * authenticated backend-proxied source document viewing (BUG-04), confirmed vs possible match
 * badges, in-place read/unread/acknowledge/dismiss/mute actions, and verified party alias &
 * mute rules.
 */
export function WorkspaceActiveAlertsCard({
  enabled = true,
  limit = 12,
}: {
  enabled?: boolean;
  limit?: number;
}) {
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState("");
  const [eventType, setEventType] = useState("");
  const [readState, setReadState] = useState<"all" | "unread" | "read" | "acknowledged">("all");
  const [courtFilter, setCourtFilter] = useState("");
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [showRulesPanel, setShowRulesPanel] = useState(false);
  const [ruleKind, setRuleKind] = useState<"alias" | "muted">("alias");
  const [canonicalParty, setCanonicalParty] = useState("");
  const [aliasName, setAliasName] = useState("");
  const [deletingRule, setDeletingRule] = useState<WorkspaceAlertPartyRuleRecord | null>(null);
  const [openingSourceId, setOpeningSourceId] = useState<string | null>(null);
  const [optimisticUnreadCount, setOptimisticUnreadCount] = useState<number | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.length = 0;
    };
  }, []);

  const baseFilters: Omit<WorkspaceActiveAlertsFilter, "offset"> = useMemo(
    () => ({
      limit,
      q: searchText.trim() || undefined,
      event_type: eventType || undefined,
      read_state: readState,
      court: courtFilter.trim() || undefined,
      include_dismissed: includeDismissed,
    }),
    [courtFilter, eventType, includeDismissed, limit, readState, searchText],
  );

  const alertsQuery = useInfiniteQuery({
    queryKey: ["matters", "active-alerts", baseFilters],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchWorkspaceActiveAlerts(
        pageParam > 0 ? { ...baseFilters, offset: pageParam } : baseFilters,
      ),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + (page.alerts?.length ?? 0), 0);
      const total = lastPage.total_count ?? loaded;
      const hasMore =
        typeof lastPage.has_more === "boolean" ? lastPage.has_more : loaded < total;
      return hasMore && (lastPage.alerts?.length ?? 0) > 0 ? loaded : undefined;
    },
    enabled,
  });

  // Clear optimistic override once fresh server data lands.
  useEffect(() => {
    if (alertsQuery.dataUpdatedAt > 0) {
      setOptimisticUnreadCount(null);
    }
  }, [alertsQuery.dataUpdatedAt]);

  const rulesQuery = useQuery({
    queryKey: ["matters", "active-alerts", "party-rules"],
    queryFn: fetchWorkspaceAlertPartyRules,
    enabled: enabled && showRulesPanel,
  });

  const actionMutation = useMutation({
    mutationFn: ({
      alert,
      action,
    }: {
      alert: WorkspaceActiveAlert;
      action: "mark_read" | "mark_unread" | "acknowledge" | "dismiss" | "restore" | "mute_party";
    }) =>
      performWorkspaceAlertAction(alert.id, {
        action,
        matter_id: alert.matter_id,
        event_type: alert.alert_type,
        title: alert.title,
        matched_party: alert.matched_party ?? alert.matter_title,
        case_number: alert.case_number,
        cnr_number: alert.cnr_number,
        court_name: alert.court_name,
      }),
    onSuccess: async (resp, vars) => {
      if (typeof resp?.unread_count === "number") {
        setOptimisticUnreadCount(resp.unread_count);
      }
      await queryClient.invalidateQueries({ queryKey: ["matters", "active-alerts"] });
      if (vars.action === "mute_party") {
        toast.success("Party muted for future alerts.");
      }
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update alert state."));
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () =>
      createWorkspaceAlertPartyRule({
        rule_kind: ruleKind,
        canonical_party: canonicalParty.trim(),
        alias_name: aliasName.trim() || canonicalParty.trim(),
      }),
    onSuccess: async () => {
      setCanonicalParty("");
      setAliasName("");
      await queryClient.invalidateQueries({ queryKey: ["matters", "active-alerts"] });
      toast.success(ruleKind === "muted" ? "Party mute rule added." : "Party alias saved.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save party alert rule."));
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (ruleId: string) => deleteWorkspaceAlertPartyRule(ruleId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["matters", "active-alerts"] });
      toast.success("Rule removed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not delete rule."));
    },
  });

  const handleOpenProxiedSource = async (alert: WorkspaceActiveAlert, apiPath: string) => {
    setOpeningSourceId(alert.id);
    try {
      const separator = apiPath.includes("?") ? "&" : "?";
      const fetchUrl = `${API_BASE_URL}${apiPath}${separator}inline=true`;
      const fetched = await fetchBlobWithTimeout(fetchUrl, {
        method: "GET",
        credentials: "include",
      });
      if (!fetched.ok) {
        let detail = `Could not open the court source document (HTTP ${fetched.status}).`;
        try {
          const text = await fetched.blob.text();
          const parsed = JSON.parse(text) as { detail?: string };
          if (parsed?.detail && typeof parsed.detail === "string") {
            detail = parsed.detail;
          }
        } catch {
          // Preserve status-based fallback when body is non-JSON or unreadable.
        }
        toast.error(detail);
        return;
      }
      if (!fetched.blob || fetched.blob.size === 0) {
        toast.error("Source document was empty or unavailable.");
        return;
      }
      const downloadName = fileNameFromDisposition(
        fetched.headers.get("content-disposition") ?? "",
        "court-order.pdf",
      );
      saveBlob(fetched.blob, safeDownloadName(downloadName, "court-order.pdf"));
      if (!alert.is_read) {
        actionMutation.mutate({ alert, action: "mark_read" });
      }
    } catch (err) {
      toast.error(
        apiErrorMessage(
          err,
          "Could not open the court source document right now. Please try again later.",
        ),
      );
    } finally {
      setOpeningSourceId(null);
    }
  };

  const pages = alertsQuery.data?.pages ?? [];
  const firstPage = pages[0];
  const latestPage = pages[pages.length - 1];
  const alerts = useMemo(() => {
    const seen = new Set<string>();
    const combined: WorkspaceActiveAlert[] = [];
    for (const page of pages) {
      for (const item of page.alerts ?? []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        combined.push(item);
      }
    }
    return combined;
  }, [pages]);

  const totalCount = latestPage?.total_count ?? firstPage?.total_count ?? alerts.length;
  const serverUnreadCount = latestPage?.unread_count ?? firstPage?.unread_count ?? 0;
  const unreadCount = optimisticUnreadCount ?? serverUnreadCount;

  return (
    <Card data-testid="workspace-active-alerts-card">
      <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle as="h2" className="flex flex-wrap items-center gap-2">
            <BellRing className="h-4 w-4 text-[var(--color-brand-600)]" aria-hidden />
            Active alerts
            {unreadCount > 0 ? (
              <Badge tone="brand" data-testid="active-alerts-unread-badge">
                {unreadCount} unread
              </Badge>
            ) : null}
          </CardTitle>
          <CardDescription>
            eCourts updates, status changes, official cause-list matches, new orders, and related
            matters connected to your workspace.
          </CardDescription>
          {firstPage?.last_checked_at ? (
            <p
              className="mt-1 text-xs text-[var(--color-mute)]"
              data-testid="active-alerts-last-checked"
            >
              Last checked {formatLegalDateTime(firstPage.last_checked_at)}
              {firstPage.source_status_note ? ` · ${firstPage.source_status_note}` : ""}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowRulesPanel((v) => !v)}
            data-testid="active-alerts-party-rules-toggle"
          >
            <Settings2 className="h-3.5 w-3.5" aria-hidden /> Party aliases &amp; mutes
          </Button>
          <Button
            href="/app/case-tracking"
            variant="outline"
            size="sm"
            className="whitespace-nowrap"
          >
            Case tracking
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {/* ENH-002: Filter controls (searched across the complete workspace alert dataset) */}
        <div
          className="grid gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/50 p-2.5 sm:grid-cols-2 2xl:grid-cols-4"
          data-testid="active-alerts-filters"
        >
          <Input
            aria-label="Search active alerts"
            placeholder="Search matter, party, case no…"
            className="h-8 text-xs"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            data-testid="active-alerts-search"
          />
          <select
            aria-label="Filter by alert type"
            className="h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            data-testid="active-alerts-event-type"
          >
            <option value="">All event types</option>
            {Object.entries(ALERT_TYPE_LABEL).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by read status"
            className="h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
            value={readState}
            onChange={(e) => setReadState(e.target.value as typeof readState)}
            data-testid="active-alerts-read-state"
          >
            <option value="all">All alerts</option>
            <option value="unread">Unread only</option>
            <option value="read">Read</option>
            <option value="acknowledged">Acknowledged</option>
          </select>
          <div className="flex min-w-0 items-center gap-2">
            <Input
              aria-label="Filter by court"
              placeholder="Court filter…"
              className="h-8 min-w-0 flex-1 text-xs"
              value={courtFilter}
              onChange={(e) => setCourtFilter(e.target.value)}
            />
            <label className="flex shrink-0 items-center gap-1 text-xs text-[var(--color-mute)]">
              <input
                type="checkbox"
                checked={includeDismissed}
                onChange={(e) => setIncludeDismissed(e.target.checked)}
                data-testid="active-alerts-show-dismissed"
              />
              Dismissed
            </label>
          </div>
        </div>

        {/* ENH-002: Party aliases & mute rules manager */}
        {showRulesPanel ? (
          <div
            className="space-y-3 rounded-lg border border-[var(--color-line)] bg-white p-3"
            data-testid="active-alerts-party-rules-panel"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[var(--color-ink)]">
                Verified party aliases &amp; muted parties
              </h3>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowRulesPanel(false)}
              >
                <X className="h-3.5 w-3.5" aria-hidden /> Close
              </Button>
            </div>
            <form
              className="grid gap-2 sm:grid-cols-4 sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                const canonicalErr = meaningfulTextError(canonicalParty, "Party name", {
                  required: true,
                  minLength: 2,
                  maxLength: 200,
                });
                if (canonicalErr) {
                  toast.error(canonicalErr);
                  return;
                }
                if (aliasName.trim()) {
                  const aliasErr = meaningfulTextError(aliasName, "Alias / variant", {
                    required: false,
                    minLength: 2,
                    maxLength: 200,
                  });
                  if (aliasErr) {
                    toast.error(aliasErr);
                    return;
                  }
                }
                createRuleMutation.mutate();
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor="alert-rule-kind">Rule type</Label>
                <select
                  id="alert-rule-kind"
                  className="h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs"
                  value={ruleKind}
                  onChange={(e) => setRuleKind(e.target.value as "alias" | "muted")}
                >
                  <option value="alias">Verified alias</option>
                  <option value="muted">Mute party</option>
                </select>
              </div>
              <div>
                <Label htmlFor="alert-rule-canonical">Party name</Label>
                <Input
                  id="alert-rule-canonical"
                  className="h-8 text-xs"
                  value={canonicalParty}
                  onChange={(e) => setCanonicalParty(e.target.value)}
                  placeholder="e.g. Acme Infrastructure Pvt Ltd"
                  data-testid="alert-rule-canonical-input"
                />
              </div>
              <div>
                <Label htmlFor="alert-rule-alias">Alias / variant</Label>
                <Input
                  id="alert-rule-alias"
                  className="h-8 text-xs"
                  value={aliasName}
                  onChange={(e) => setAliasName(e.target.value)}
                  placeholder="e.g. Acme Infra"
                  data-testid="alert-rule-alias-input"
                />
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={createRuleMutation.isPending}
                data-testid="alert-rule-save-btn"
              >
                Save rule
              </Button>
            </form>
            {rulesQuery.isError ? (
              <QueryErrorState
                error={rulesQuery.error}
                title="Could not load alert party rules"
                onRetry={() => void rulesQuery.refetch()}
              />
            ) : (rulesQuery.data?.rules ?? []).length > 0 ? (
              <ul className="divide-y divide-[var(--color-line-2)] text-xs">
                {(rulesQuery.data?.rules ?? []).map((rule) => (
                  <li key={rule.id} className="flex items-center justify-between gap-2 py-1.5">
                    <div>
                      <Badge tone={rule.rule_kind === "muted" ? "warning" : "neutral"}>
                        {rule.rule_kind === "muted" ? "Muted" : "Alias"}
                      </Badge>{" "}
                      <span className="font-medium text-[var(--color-ink)]">
                        {rule.canonical_party}
                      </span>
                      {rule.alias_name !== rule.canonical_party ? (
                        <span className="text-[var(--color-mute)]"> → {rule.alias_name}</span>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={deleteRuleMutation.isPending}
                      onClick={() => setDeletingRule(rule)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[var(--color-mute)]">
                No party aliases or muted rules configured yet.
              </p>
            )}
            {deletingRule ? (
              <ConfirmDialog
                open
                onOpenChange={(open) => {
                  if (!open) setDeletingRule(null);
                }}
                title={`Remove ${deletingRule.rule_kind === "muted" ? "mute" : "alias"} rule for "${deletingRule.canonical_party}"?`}
                description="Future alerts will stop using this party alias or mute rule."
                confirmLabel="Remove rule"
                pendingLabel="Removing…"
                onConfirm={() => deleteRuleMutation.mutateAsync(deletingRule.id)}
                errorFallback="Could not remove this rule."
                testId="alert-rule-delete-dialog"
              />
            ) : null}
          </div>
        ) : null}

        {alertsQuery.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : alertsQuery.isError ? (
          <QueryErrorState
            error={alertsQuery.error}
            title="Could not load workspace alerts"
            onRetry={() => void alertsQuery.refetch()}
          />
        ) : alerts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--color-line)] bg-[var(--color-bg-2)]/50 px-4 py-4 text-sm text-[var(--color-mute)]">
            {searchText.trim() || eventType || courtFilter.trim() || readState !== "all"
              ? "No active alerts match your current filters."
              : "No active alerts for your workspace matters yet."}{" "}
            Bookmark your matters by CNR in{" "}
            <Link
              href="/app/case-tracking"
              className="font-medium text-[var(--color-brand-700)] hover:underline"
            >
              Case tracking
            </Link>{" "}
            to receive automatic eCourts hearing, order, status, and related-matter updates here.
          </div>
        ) : (
          <>
            <ul
              className="divide-y divide-[var(--color-line-2)]"
              data-testid="workspace-active-alerts-list"
            >
              {alerts.map((alert) => {
                const targetHref =
                  internalAppHref(alert.href) ??
                  (alert.matter_id
                    ? `/app/matters/${encodeURIComponent(alert.matter_id)}`
                    : "/app/matters");
                const rawSource = alert.source_url ?? alert.order_pdf_url ?? null;
                const proxiedApiPath = isInternalApiSourcePath(rawSource) ? rawSource : null;
                const sourceHref = proxiedApiPath
                  ? null
                  : externalHref(safeExternalHttpsUrl(rawSource));
                const isRead = Boolean(alert.is_read);
                const isAck = Boolean(alert.acknowledged_at);
                const isDismissed = Boolean(alert.dismissed_at);
                const isOpeningSource = openingSourceId === alert.id;

                return (
                  <li
                    key={alert.id}
                    className={`py-3 first:pt-0 last:pb-0 ${!isRead ? "bg-[var(--color-brand-50)]/30" : ""}`}
                    data-testid={`active-alert-item-${alert.id}`}
                  >
                    <div className="flex flex-col gap-2 rounded-md p-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <Link
                          href={targetHref}
                          className="group min-w-0 flex-1"
                          onClick={() => {
                            if (!isRead) {
                              actionMutation.mutate({ alert, action: "mark_read" });
                            }
                          }}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            {!isRead ? (
                              <span
                                className="h-2 w-2 rounded-full bg-[var(--color-brand-600)]"
                                aria-label="Unread"
                              />
                            ) : null}
                            <Badge tone={alert.severity === "high" ? "warning" : "neutral"}>
                              {enumLabel(alert.alert_type, ALERT_TYPE_LABEL)}
                            </Badge>
                            <Badge tone="neutral">
                              {enumLabel(alert.source, SOURCE_LABEL)}
                            </Badge>
                            {alert.match_confidence ? (
                              <Badge
                                tone={
                                  alert.match_confidence === "confirmed" ? "success" : "warning"
                                }
                              >
                                {alert.match_confidence === "confirmed"
                                  ? "Confirmed match"
                                  : "Possible match"}
                              </Badge>
                            ) : null}
                            {isAck ? <Badge tone="success">Acknowledged</Badge> : null}
                            {alert.matter_code ? (
                              <span className="tabular-nums text-xs text-[var(--color-mute)]">
                                {alert.matter_code}
                              </span>
                            ) : null}
                            {alert.court_name ? (
                              <span className="text-xs text-[var(--color-mute)]">
                                · {alert.court_name}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 text-sm font-medium text-[var(--color-ink)] group-hover:text-[var(--color-brand-700)]">
                            {alert.title}
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-xs text-[var(--color-ink-2)]">
                            {alert.summary}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-[var(--color-mute)]">
                            {alert.matter_title ? <span>{alert.matter_title}</span> : null}
                            {alert.match_reason ? <span>· {alert.match_reason}</span> : null}
                            <span>· {formatLegalDateTime(alert.occurred_at)}</span>
                          </div>
                        </Link>
                        <Link
                          href={targetHref}
                          aria-label={`Open ${alert.title}`}
                          onClick={() => {
                            if (!isRead) {
                              actionMutation.mutate({ alert, action: "mark_read" });
                            }
                          }}
                          className="mt-1 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-brand-700)]"
                        >
                          Open
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </div>

                      {/* ENH-002: In-place persisted alert actions */}
                      <div className="flex flex-wrap items-center gap-1.5 pl-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          disabled={actionMutation.isPending}
                          onClick={() =>
                            actionMutation.mutate({
                              alert,
                              action: isRead ? "mark_unread" : "mark_read",
                            })
                          }
                          data-testid={`alert-action-read-${alert.id}`}
                        >
                          <Check className="h-3 w-3" aria-hidden />
                          {isRead ? "Mark unread" : "Mark read"}
                        </Button>
                        {!isAck ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={actionMutation.isPending}
                            onClick={() =>
                              actionMutation.mutate({ alert, action: "acknowledge" })
                            }
                            data-testid={`alert-action-ack-${alert.id}`}
                          >
                            <CheckCheck className="h-3 w-3" aria-hidden /> Acknowledge
                          </Button>
                        ) : null}
                        {alert.matched_party ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={actionMutation.isPending}
                            onClick={() =>
                              actionMutation.mutate({ alert, action: "mute_party" })
                            }
                            data-testid={`alert-action-mute-${alert.id}`}
                          >
                            <BellOff className="h-3 w-3" aria-hidden /> Mute party
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          disabled={actionMutation.isPending}
                          onClick={() =>
                            actionMutation.mutate({
                              alert,
                              action: isDismissed ? "restore" : "dismiss",
                            })
                          }
                          data-testid={`alert-action-dismiss-${alert.id}`}
                        >
                          {isDismissed ? (
                            <>
                              <RotateCcw className="h-3 w-3" aria-hidden /> Restore
                            </>
                          ) : (
                            <>
                              <X className="h-3 w-3" aria-hidden /> Dismiss
                            </>
                          )}
                        </Button>
                        {proxiedApiPath ? (
                          <button
                            type="button"
                            disabled={isOpeningSource}
                            onClick={() => void handleOpenProxiedSource(alert, proxiedApiPath)}
                            data-testid={`alert-source-btn-${alert.id}`}
                            className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] hover:underline disabled:text-[var(--color-disabled-text)]"
                          >
                            {isOpeningSource ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Opening…
                              </>
                            ) : (
                              <>
                                Source <ExternalLink className="h-3 w-3" aria-hidden />
                              </>
                            )}
                          </button>
                        ) : sourceHref ? (
                          <a
                            href={sourceHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid={`alert-source-link-${alert.id}`}
                            className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                          >
                            Source <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                        ) : alert.alert_type === "cause_list_update" ? (
                          <Link
                            href={targetHref}
                            data-testid={`alert-cause-list-link-${alert.id}`}
                            className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                          >
                            View in Cause List <ArrowUpRight className="h-3 w-3" aria-hidden />
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {totalCount > 0 ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line-2)] pt-3 text-xs text-[var(--color-mute)]"
                data-testid="active-alerts-pagination"
              >
                <span data-testid="active-alerts-showing-count">
                  Showing {alerts.length} of {totalCount} {totalCount === 1 ? "alert" : "alerts"}
                </span>
                {alertsQuery.hasNextPage ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={alertsQuery.isFetchingNextPage}
                    onClick={() => void alertsQuery.fetchNextPage()}
                    data-testid="active-alerts-load-more"
                  >
                    {alertsQuery.isFetchingNextPage ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading more…
                      </>
                    ) : (
                      `Load more alerts (${Math.max(0, totalCount - alerts.length)} remaining)`
                    )}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
