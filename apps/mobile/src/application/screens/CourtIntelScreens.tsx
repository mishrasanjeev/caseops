import React, { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import {
  Linking,
  RefreshControl,
  ScrollView,
  Share,
  Switch,
  Text,
  View,
} from "react-native";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import type { MatterRef } from "../../domain/contracts";
import type { ContractsIpOpsRepository } from "../../domain/contracts-ip-ops";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import type { RequestBytes } from "../../viewer/contracts";
import {
  formatPortfolioReportCsv,
  meaningfulTextError,
  sanitizeDirectoryEmail,
  validateRelatedMattersSearchInput,
  validateVcMeetingUrl,
  type BulkOrderImportJob,
  type BulkOrderImportPreview,
  type CourtVcEndpoint,
  type Dec22ParityRepository,
  type MatterCourtCard,
  type OfficialCauseListEntry,
  type OfficialCauseListSnapshot,
  type OfficialCauseListType,
  type PortfolioReportColumnsState,
  type PortfolioReportPreview,
  type RelatedIndianCourtRecord,
  type RelatedMattersSearchResult,
  type WorkspaceActiveAlert,
  type WorkspaceAlertActionKind,
} from "../../domain/dec22-parity";
import { mutationFailureMessage } from "../../domain/repository";
import { safeHttpsUrl } from "../../domain/safe-url";
import { openPrivateExportFile } from "../../files/private-export";
import { AsyncJobBanner } from "../../components/AsyncJobBanner";
import {
  ActionChip,
  ChamberIcon,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  formatShortDateTime,
  useDebouncedValue,
  useToast,
} from "../../components/BoundRegister";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { Empty, ResourceView } from "../../components/Content";
import { colors, fonts, styles } from "../../components/theme";
import { useResource } from "../useResource";

async function openVerifiedHttpsUrl(
  rawUrl: string | null | undefined,
  toast: { show: (message: string, tone?: "info" | "success" | "danger") => void },
) {
  const safe = safeHttpsUrl(rawUrl);
  if (!safe) {
    toast.show("Link is not a valid https:// address.", "danger");
    return;
  }
  try {
    await Linking.openURL(safe);
  } catch {
    toast.show("Could not open external link on this device.", "danger");
  }
}

// ---------------------------------------------------------------------------
// 1. Compact Active Alerts Preview Banner for TodayScreen (MOM-003, ENH-002)
// ---------------------------------------------------------------------------

export function TodayActiveAlertsBanner({
  dec22,
  reloadNonce = 0,
  onOpenAlerts,
  onOpenMatter,
  onOpenHref,
}: {
  dec22: Dec22ParityRepository;
  reloadNonce?: number;
  onOpenAlerts: () => void;
  onOpenMatter: (matter: MatterRef) => void;
  onOpenHref?: (href: string) => boolean;
}) {
  const { resource } = useResource(`today:active-alerts:${reloadNonce}`, (signal) =>
    dec22.listActiveAlerts({ limit: 5, read_state: "unread" }, signal),
  );

  if (resource.state !== "ready") return null;
  const { unread_count, alerts, tracked_matter_count } = resource.data;
  const top = alerts[0] ?? null;

  return (
    <SurfaceCard
      testID="today-active-alerts-card"
      accentColor={unread_count > 0 ? colors.warning : colors.success}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <ChamberIcon
            name="notifications-outline"
            size={18}
            color={unread_count > 0 ? colors.warning : colors.success}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.heading}>
              {unread_count > 0
                ? `${unread_count} unread workspace alert${unread_count === 1 ? "" : "s"}`
                : "Active alerts up to date"}
            </Text>
            <Text style={styles.muted}>
              Monitoring {tracked_matter_count} tracked matter
              {tracked_matter_count === 1 ? "" : "s"} across courts & orders
            </Text>
          </View>
        </View>
        <ActionChip
          testID="today-open-active-alerts"
          label="Open Alerts"
          icon="chevron-forward"
          variant={unread_count > 0 ? "primary" : "secondary"}
          onPress={onOpenAlerts}
        />
      </View>
      {top ? (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.line,
            paddingTop: 10,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <StatusMarker status="warning" label={formatEnumLabel(top.alert_type)} />
            <StatusMarker
              status={top.match_confidence === "confirmed" ? "verified" : "info"}
              label={top.match_confidence === "confirmed" ? "Confirmed" : "Possible match"}
            />
          </View>
          <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]} numberOfLines={2}>
            {top.title}
          </Text>
          {top.summary ? (
            <Text style={styles.muted} numberOfLines={2}>
              {top.summary}
            </Text>
          ) : null}
          {top.href || (top.matter_id && top.matter_title) ? (
            <ActionChip
              label={top.matter_id ? `Open ${top.matter_code || "Matter"}` : "Open Alert"}
              icon="briefcase-outline"
              variant="outline"
              onPress={() => {
                if (!top.is_read) {
                  void dec22
                    .actOnActiveAlert(top.id, {
                      action: "mark_read",
                      matter_id: top.matter_id,
                      event_type: top.alert_type,
                      title: top.title,
                    })
                    .catch(() => undefined);
                }
                if (top.href && onOpenHref?.(top.href)) {
                  return;
                }
                if (top.matter_id && top.matter_title) {
                  onOpenMatter({
                    id: top.matter_id,
                    matter_code: top.matter_code ?? "",
                    title: top.matter_title,
                  });
                }
              }}
            />
          ) : null}
        </View>
      ) : null}
    </SurfaceCard>
  );
}

// ---------------------------------------------------------------------------
// 2. Active Alerts Centre & Party Alias/Mute Rules (MOM-003, ENH-002)
// ---------------------------------------------------------------------------

export function ActiveAlertsScreen({
  dec22,
  capabilities,
  onOpenMatter,
  onOpenHref,
  backHandler,
}: {
  dec22: Dec22ParityRepository;
  capabilities: readonly string[];
  onOpenMatter: (matter: MatterRef) => void;
  onOpenHref?: (href: string) => boolean;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canWrite =
    capabilities.length === 0 || capabilities.includes("matters:write");
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const [readState, setReadState] = useState<"all" | "unread" | "read" | "acknowledged">("all");
  const [eventType, setEventType] = useState<string>("all");
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [muteTarget, setMuteTarget] = useState<WorkspaceActiveAlert | null>(null);
  const [muteError, setMuteError] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [ruleKind, setRuleKind] = useState<"alias" | "muted">("alias");
  const [canonicalParty, setCanonicalParty] = useState("");
  const [aliasName, setAliasName] = useState("");
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [savingRule, setSavingRule] = useState(false);
  const [pendingDeleteRuleId, setPendingDeleteRuleId] = useState<string | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);
  const deletingRuleRef = useRef(false);
  const [ruleDeleteError, setRuleDeleteError] = useState<string | null>(null);
  const [extraAlerts, setExtraAlerts] = useState<WorkspaceActiveAlert[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const alertsEpochRef = useRef(0);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const [hasMoreOverride, setHasMoreOverride] = useState<boolean | null>(null);
  const [unreadOverride, setUnreadOverride] = useState<number | null>(null);

  const alertsKey = `active-alerts:${debouncedQuery}:${readState}:${eventType}:${includeDismissed}`;
  const { resource, reload } = useResource(alertsKey, (signal) =>
    dec22.listActiveAlerts(
      {
        limit: 50,
        offset: 0,
        q: debouncedQuery,
        read_state: readState,
        event_type: eventType,
        include_dismissed: includeDismissed,
      },
      signal,
    ),
  );
  const rulesRes = useResource(
    "active-alerts:party-rules",
    (signal) => dec22.listAlertPartyRules(signal),
    rulesOpen,
  );

  const resetPagination = () => {
    alertsEpochRef.current += 1;
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setExtraAlerts([]);
    setHasMoreOverride(null);
    setUnreadOverride(null);
  };

  const reloadAlerts = () => {
    resetPagination();
    reload();
  };

  useEffect(() => {
    resetPagination();
  }, [alertsKey]);

  useEffect(() => {
    return () => {
      alertsEpochRef.current += 1;
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
    };
  }, []);

  const handleLoadMore = async (currentCount: number) => {
    if (loadingMore || loadingMoreRef.current) return;
    const epoch = alertsEpochRef.current;
    const filterKey = alertsKey;
    const primaryIds = new Set(
      resource.state === "ready" ? resource.data.alerts.map((a) => a.id) : [],
    );
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const next = await dec22.listActiveAlerts(
        {
          limit: 50,
          offset: currentCount,
          q: debouncedQuery,
          read_state: readState,
          event_type: eventType,
          include_dismissed: includeDismissed,
        },
        controller.signal,
      );
      if (
        alertsEpochRef.current !== epoch ||
        filterKey !== alertsKey ||
        controller.signal.aborted
      ) {
        return;
      }
      setExtraAlerts((prev) => {
        const seen = new Set(primaryIds);
        for (const item of prev) seen.add(item.id);
        const merged = [...prev];
        for (const item of next.alerts) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setHasMoreOverride(next.has_more);
      setUnreadOverride(next.unread_count);
    } catch (err) {
      if (alertsEpochRef.current !== epoch || controller.signal.aborted) return;
      toast.show(mutationFailureMessage(err, "Could not load more alerts."), "danger");
    } finally {
      if (alertsEpochRef.current === epoch) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
        if (loadMoreAbortRef.current === controller) {
          loadMoreAbortRef.current = null;
        }
      }
    }
  };

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (muteTarget) {
        if (busyId !== null) return true;
        setMuteTarget(null);
        setMuteError(null);
        return true;
      }
      if (rulesOpen) {
        if (savingRule || deletingRuleId !== null) return true;
        setPendingDeleteRuleId(null);
        setRuleDeleteError(null);
        setRulesOpen(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, rulesOpen, muteTarget, busyId, savingRule, deletingRuleId]);

  const handleAction = async (alert: WorkspaceActiveAlert, action: WorkspaceAlertActionKind) => {
    if (busyId !== null) return;
    setBusyId(`${alert.id}:${action}`);
    try {
      const res = await dec22.actOnActiveAlert(alert.id, {
        action,
        matter_id: alert.matter_id,
        event_type: alert.alert_type,
        title: alert.title,
        matched_party: alert.matched_party,
        case_number: alert.case_number,
        cnr_number: alert.cnr_number,
        court_name: alert.court_name,
      });
      if (res.unread_count !== null) {
        setUnreadOverride(res.unread_count);
      }
      setExtraAlerts([]);
      setHasMoreOverride(null);
      toast.show(`Alert updated (${formatEnumLabel(action)}).`, "success");
      reloadAlerts();
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmMute = async () => {
    if (!muteTarget || busyId !== null) return;
    const alert = muteTarget;
    setBusyId(`${alert.id}:mute_party`);
    setMuteError(null);
    try {
      const res = await dec22.actOnActiveAlert(alert.id, {
        action: "mute_party",
        matter_id: alert.matter_id,
        event_type: alert.alert_type,
        title: alert.title,
        matched_party: alert.matched_party,
        case_number: alert.case_number,
        cnr_number: alert.cnr_number,
        court_name: alert.court_name,
      });
      if (res.unread_count !== null) {
        setUnreadOverride(res.unread_count);
      }
      setMuteTarget(null);
      setMuteError(null);
      toast.show(`Alert updated (${formatEnumLabel("mute_party")}).`, "success");
      reloadAlerts();
    } catch (err) {
      setMuteError(mutationFailureMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRule = async () => {
    if (savingRule) return;
    const pErr = meaningfulTextError(canonicalParty, "Canonical party", 2);
    if (pErr) {
      setRuleError(pErr);
      return;
    }
    const aErr = meaningfulTextError(aliasName, "Alias or muted name", 2);
    if (aErr) {
      setRuleError(aErr);
      return;
    }
    setRuleError(null);
    setSavingRule(true);
    try {
      await dec22.createAlertPartyRule({
        rule_kind: ruleKind,
        canonical_party: canonicalParty.trim(),
        alias_name: aliasName.trim(),
      });
      setCanonicalParty("");
      setAliasName("");
      toast.show("Party alert rule saved.", "success");
      rulesRes.reload();
      reloadAlerts();
    } catch (err) {
      setRuleError(mutationFailureMessage(err));
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (deletingRuleRef.current || deletingRuleId !== null) return;
    deletingRuleRef.current = true;
    setDeletingRuleId(ruleId);
    setRuleDeleteError(null);
    try {
      await dec22.deleteAlertPartyRule(ruleId);
      setPendingDeleteRuleId(null);
      toast.show("Party rule removed.", "success");
      rulesRes.reload();
      reloadAlerts();
    } catch (err) {
      setRuleDeleteError(mutationFailureMessage(err));
    } finally {
      deletingRuleRef.current = false;
      setDeletingRuleId(null);
    }
  };

  return (
    <ScrollView
      testID="active-alerts-screen"
      style={styles.fill}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={resource.state === "loading"} onRefresh={reloadAlerts} />
      }
    >
      <RegisterHeader
        eyebrow="Workspace Monitoring"
        title="Alerts"
        subtitle="Court orders, hearing updates, cause-list changes, and related cases for your visible matters."
        action={
          <ActionChip
            testID="alerts-party-rules-btn"
            label="Party Rules"
            icon="options-outline"
            variant="secondary"
            onPress={() => {
              setPendingDeleteRuleId(null);
              setRuleDeleteError(null);
              setRuleError(null);
              setRulesOpen(true);
            }}
          />
        }
      />

      <SearchBar
        testID="alerts-search-input"
        value={query}
        onChangeText={setQuery}
        onSubmit={() => reloadAlerts()}
        onClear={() => setQuery("")}
        placeholder="Filter by title, court, case no., or party..."
      />

      <FilterChipRow
        testID="alerts-read-filter"
        value={readState}
        onChange={setReadState}
        options={[
          { value: "all", label: "All" },
          { value: "unread", label: "Unread" },
          { value: "read", label: "Read" },
          { value: "acknowledged", label: "Acknowledged" },
        ]}
      />

      <FilterChipRow
        testID="alerts-type-filter"
        value={eventType}
        onChange={setEventType}
        options={[
          { value: "all", label: "All Types" },
          { value: "new_order", label: "Orders" },
          { value: "hearing_update", label: "Hearings" },
          { value: "cause_list_update", label: "Cause list" },
          { value: "related_matter", label: "Related" },
          { value: "new_notice", label: "Notices" },
        ]}
      />

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingVertical: 4,
        }}
      >
        <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>Show dismissed alerts</Text>
        <Switch
          testID="alerts-show-dismissed-switch"
          value={includeDismissed}
          onValueChange={setIncludeDismissed}
          accessibilityLabel="Show dismissed alerts"
          accessibilityState={{ checked: includeDismissed }}
        />
      </View>

      <ResourceView resource={resource} reload={reload}>
        {(data) => {
          const seen = new Set<string>();
          const combinedAlerts: WorkspaceActiveAlert[] = [];
          for (const item of [...data.alerts, ...extraAlerts]) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            combinedAlerts.push(item);
          }
          const unreadCount = unreadOverride ?? data.unread_count;
          const hasMore = hasMoreOverride ?? data.has_more;

          return (
          <View style={{ gap: 12 }}>
            <CounterStrip
              items={[
                { key: "unread", label: "Unread", value: unreadCount, tone: unreadCount > 0 ? "warning" : "success" },
                { key: "total", label: "Total", value: data.total_count },
                { key: "tracked", label: "Tracked", value: data.tracked_matter_count, tone: "info" },
              ]}
            />
            {data.source_status_note ? (
              <InlineBanner tone="info" message={data.source_status_note} />
            ) : null}
            {combinedAlerts.length === 0 ? (
              <Empty
                title="No matching alerts"
                message="New court orders, hearing reschedules, and related cases will appear here automatically."
              />
            ) : (
              <>
                <Text testID="alerts-showing-count" style={styles.muted}>
                  {`Showing ${combinedAlerts.length} of ${data.total_count} alert${data.total_count === 1 ? "" : "s"}`}
                </Text>
                {combinedAlerts.map((alert) => {
                const accent =
                  alert.severity === "high"
                    ? colors.danger
                    : alert.severity === "medium"
                      ? colors.warning
                      : undefined;
                const isProxiedSource = Boolean(
                  alert.source_url && alert.source_url.startsWith("/api/"),
                );
                return (
                  <SurfaceCard
                    key={alert.id}
                    testID={`alert-card-${alert.id}`}
                    accentColor={accent}
                  >
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      <StatusMarker
                        status={alert.severity === "high" ? "failed" : "warning"}
                        label={formatEnumLabel(alert.alert_type)}
                      />
                      <StatusMarker
                        status={alert.match_confidence === "confirmed" ? "verified" : "info"}
                        label={
                          alert.match_confidence === "confirmed"
                            ? "Confirmed match"
                            : "Possible match"
                        }
                      />
                      {!alert.is_read ? <StatusMarker status="active" label="Unread" /> : null}
                      {alert.acknowledged_at ? (
                        <StatusMarker status="completed" label="Acknowledged" />
                      ) : null}
                      {alert.dismissed_at ? (
                        <StatusMarker status="closed" label="Dismissed" />
                      ) : null}
                    </View>
                    <Text style={styles.heading}>{alert.title}</Text>
                    {alert.summary ? <Text style={styles.body}>{alert.summary}</Text> : null}
                    <Text style={styles.muted}>
                      {[
                        alert.court_name,
                        alert.case_number,
                        alert.cnr_number ? `CNR ${alert.cnr_number}` : null,
                        alert.occurred_at ? formatShortDateTime(alert.occurred_at) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {alert.match_reason ? (
                      <Text style={styles.muted}>Match: {alert.match_reason}</Text>
                    ) : null}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
                      {alert.href || (alert.matter_id && alert.matter_title) ? (
                        <ActionChip
                          testID={`alert-open-matter-${alert.id}`}
                          label={
                            alert.matter_id
                              ? alert.matter_code || "Open Matter"
                              : "Open Alert"
                          }
                          icon="briefcase-outline"
                          variant="primary"
                          onPress={() => {
                            if (!alert.is_read) {
                              void dec22
                                .actOnActiveAlert(alert.id, {
                                  action: "mark_read",
                                  matter_id: alert.matter_id,
                                  event_type: alert.alert_type,
                                  title: alert.title,
                                })
                                .catch(() => undefined);
                            }
                            if (alert.href && onOpenHref?.(alert.href)) {
                              return;
                            }
                            if (alert.matter_id && alert.matter_title) {
                              onOpenMatter({
                                id: alert.matter_id,
                                matter_code: alert.matter_code ?? "",
                                title: alert.matter_title,
                              });
                            }
                          }}
                        />
                      ) : null}
                      <ActionChip
                        testID={`alert-toggle-read-${alert.id}`}
                        label={alert.is_read ? "Mark unread" : "Mark read"}
                        icon="eye-outline"
                        disabled={busyId !== null}
                        onPress={() =>
                          handleAction(alert, alert.is_read ? "mark_unread" : "mark_read")
                        }
                      />
                      {!alert.acknowledged_at ? (
                        <ActionChip
                          testID={`alert-ack-${alert.id}`}
                          label="Acknowledge"
                          icon="checkmark-circle-outline"
                          variant="secondary"
                          disabled={busyId !== null}
                          onPress={() => handleAction(alert, "acknowledge")}
                        />
                      ) : null}
                      <ActionChip
                        testID={`alert-dismiss-${alert.id}`}
                        label={alert.dismissed_at ? "Restore" : "Dismiss"}
                        icon={alert.dismissed_at ? "refresh-outline" : "archive-outline"}
                        disabled={busyId !== null}
                        onPress={() =>
                          handleAction(alert, alert.dismissed_at ? "restore" : "dismiss")
                        }
                      />
                      {alert.matched_party || alert.case_number || alert.cnr_number ? (
                        <ActionChip
                          testID={`alert-mute-${alert.id}`}
                          label="Mute party"
                          icon="close-circle-outline"
                          variant="danger"
                          disabled={busyId !== null}
                          onPress={() => {
                            setMuteError(null);
                            setMuteTarget(alert);
                          }}
                        />
                      ) : null}
                      {alert.source_url ? (
                        <ActionChip
                          testID={`alert-source-${alert.id}`}
                          label={isProxiedSource ? "View Order" : "Source"}
                          icon={isProxiedSource ? "document-text-outline" : "open-outline"}
                          variant="ghost"
                          onPress={() => {
                            if (isProxiedSource) {
                              if (alert.matter_id && alert.matter_title) {
                                onOpenMatter({
                                  id: alert.matter_id,
                                  matter_code: alert.matter_code ?? "",
                                  title: alert.matter_title,
                                });
                                toast.show(
                                  "Opened linked matter to view the authorized order document.",
                                  "info",
                                );
                              } else {
                                toast.show(
                                  "Open this order from Case Tracking to view the authorized document.",
                                  "info",
                                );
                              }
                            } else {
                              void openVerifiedHttpsUrl(alert.source_url, toast);
                            }
                          }}
                        />
                      ) : null}
                    </View>
                  </SurfaceCard>
                );
              })}
                {hasMore ? (
                  <ActionChip
                    testID="alerts-load-more-btn"
                    label={loadingMore ? "Loading more alerts..." : "Load more alerts"}
                    icon="chevron-down"
                    variant="secondary"
                    fullWidth
                    disabled={loadingMore}
                    onPress={() => void handleLoadMore(combinedAlerts.length)}
                  />
                ) : null}
              </>
            )}
          </View>
          );
        }}
      </ResourceView>

      <ConfirmSheet
        visible={Boolean(muteTarget)}
        title="Mute party alerts?"
        message={`Mute future alerts matching "${muteTarget?.matched_party || muteTarget?.case_number || muteTarget?.cnr_number || "this party"}"? You can remove the mute rule anytime under Party Rules.`}
        confirmLabel="Mute Party"
        destructive
        busy={busyId !== null}
        error={muteError}
        onConfirm={() => void handleConfirmMute()}
        onCancel={() => {
          if (busyId === null) {
            setMuteTarget(null);
            setMuteError(null);
          }
        }}
        testID="alert-mute-confirm"
      />

      <SheetModal
        visible={rulesOpen}
        title="Party Aliases & Mutes"
        subtitle="Match alternate party spellings or mute noisy non-matching parties."
        closeDisabled={savingRule || deletingRuleId !== null}
        onClose={() => {
          if (!savingRule && deletingRuleId === null) {
            setPendingDeleteRuleId(null);
            setRuleDeleteError(null);
            setRulesOpen(false);
          }
        }}
        testID="alert-party-rules-sheet"
      >
        {canWrite ? (
          <View style={{ gap: 10 }}>
            <FilterChipRow
              value={ruleKind}
              onChange={setRuleKind}
              options={[
                { value: "alias", label: "Party Alias" },
                { value: "muted", label: "Mute Party" },
              ]}
            />
            <FocusedInput
              testID="party-rule-canonical-input"
              label="Canonical Party Name"
              value={canonicalParty}
              onChangeText={setCanonicalParty}
              placeholder="e.g. Acme Infrastructure Pvt. Ltd."
            />
            <FocusedInput
              testID="party-rule-alias-input"
              label={ruleKind === "alias" ? "Alternate Spelling / Alias" : "Party Name to Mute"}
              value={aliasName}
              onChangeText={setAliasName}
              placeholder="e.g. Acme Infra"
            />
            {ruleError ? <InlineBanner tone="danger" message={ruleError} /> : null}
            <ActionChip
              testID="party-rule-save-btn"
              label={savingRule ? "Saving..." : "Save Rule"}
              icon="add-outline"
              variant="primary"
              disabled={savingRule || deletingRuleId !== null}
              fullWidth
              onPress={handleSaveRule}
            />
          </View>
        ) : null}
        <SectionRule title="Saved Rules" />
        {ruleDeleteError ? (
          <InlineBanner
            testID="party-rule-delete-error"
            tone="danger"
            message={ruleDeleteError}
          />
        ) : null}
        <ResourceView resource={rulesRes.resource} reload={rulesRes.reload}>
          {(rules) =>
            rules.length === 0 ? (
              <Empty title="No party rules yet" message="Add an alias or mute rule above." />
            ) : (
              <View style={{ gap: 8 }}>
                {rules.map((r) => {
                  const isConfirming = pendingDeleteRuleId === r.id;
                  const isDeleting = deletingRuleId === r.id;
                  return (
                    <SurfaceCard key={r.id}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <StatusMarker
                            status={r.rule_kind === "muted" ? "failed" : "info"}
                            label={r.rule_kind === "muted" ? "Muted" : "Alias"}
                          />
                          <Text style={styles.body}>
                            {r.canonical_party} → {r.alias_name}
                          </Text>
                        </View>
                        {canWrite && !isConfirming ? (
                          <ActionChip
                            testID={`party-rule-delete-${r.id}`}
                            label="Remove"
                            icon="trash-outline"
                            variant="danger"
                            disabled={deletingRuleId !== null || savingRule}
                            onPress={() => {
                              setRuleDeleteError(null);
                              setPendingDeleteRuleId(r.id);
                            }}
                          />
                        ) : null}
                      </View>
                      {canWrite && isConfirming ? (
                        <View
                          testID={`party-rule-delete-confirm-box-${r.id}`}
                          style={{
                            borderTopWidth: 1,
                            borderTopColor: colors.line,
                            paddingTop: 8,
                            gap: 8,
                          }}
                        >
                          <Text style={styles.muted}>
                            Remove this party rule? Future alerts will stop using it.
                          </Text>
                          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                            <ActionChip
                              testID={`party-rule-delete-cancel-${r.id}`}
                              label="Cancel"
                              variant="outline"
                              disabled={isDeleting}
                              onPress={() => {
                                setPendingDeleteRuleId(null);
                                setRuleDeleteError(null);
                              }}
                            />
                            <ActionChip
                              testID={`party-rule-delete-confirm-${r.id}`}
                              label={isDeleting ? "Removing..." : "Confirm Remove"}
                              icon="trash-outline"
                              variant="dangerSolid"
                              disabled={deletingRuleId !== null}
                              onPress={() => void handleDeleteRule(r.id)}
                            />
                          </View>
                        </View>
                      ) : null}
                    </SurfaceCard>
                  );
                })}
              </View>
            )
          }
        </ResourceView>
      </SheetModal>
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// 3. Matter Portfolio Report Sheet — Customisable ON/OFF Columns (P2-003)
// ---------------------------------------------------------------------------

export function PortfolioReportSheet({
  visible,
  dec22,
  initialQuery = "",
  onClose,
}: {
  visible: boolean;
  dec22: Dec22ParityRepository;
  initialQuery?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [columnsState, setColumnsState] = useState<PortfolioReportColumnsState | null>(null);
  const [selectedCols, setSelectedCols] = useState<string[]>([]);
  const [filterQ, setFilterQ] = useState(initialQuery);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "intake" | "on_hold" | "disposed">("all");
  const [includeDisposed, setIncludeDisposed] = useState(true);
  const [preview, setPreview] = useState<PortfolioReportPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingCols, setSavingCols] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setFilterQ(initialQuery);
    let active = true;
    setLoading(true);
    setError(null);
    dec22
      .getPortfolioReportColumns()
      .then((res) => {
        if (!active) return;
        setColumnsState(res);
        setSelectedCols(res.selected_columns);
        return dec22.previewPortfolioReport({
          selected_columns: res.selected_columns,
          q: initialQuery || null,
          status: statusFilter === "all" ? null : statusFilter,
          include_disposed: includeDisposed,
        });
      })
      .then((prev) => {
        if (active && prev) setPreview(prev);
      })
      .catch((err) => {
        if (active) setError(mutationFailureMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [visible, initialQuery, dec22]);

  const toggleColumn = async (key: string) => {
    if (savingCols) return;
    const prev = selectedCols;
    const isOn = prev.includes(key);
    if (isOn && prev.length <= 1) {
      const msg = "Keep at least one column enabled.";
      setError(msg);
      toast.show(msg, "danger");
      return;
    }
    setError(null);
    const next = isOn ? prev.filter((c) => c !== key) : [...prev, key];
    setSelectedCols(next);
    setSavingCols(true);
    try {
      const updated = await dec22.updatePortfolioReportColumns(next);
      setColumnsState(updated);
      setSelectedCols(updated.selected_columns);
      const nextPreview = await dec22.previewPortfolioReport({
        selected_columns: updated.selected_columns,
        q: filterQ || null,
        status: statusFilter === "all" ? null : statusFilter,
        include_disposed: includeDisposed,
      });
      setPreview(nextPreview);
    } catch (err) {
      setSelectedCols(prev);
      const msg = mutationFailureMessage(err);
      setError(msg);
      toast.show(msg, "danger");
    } finally {
      setSavingCols(false);
    }
  };

  const refreshPreview = async () => {
    if (loading || savingCols) return;
    setLoading(true);
    setError(null);
    try {
      const prev = await dec22.previewPortfolioReport({
        selected_columns: selectedCols.length ? selectedCols : null,
        q: filterQ || null,
        status: statusFilter === "all" ? null : statusFilter,
        include_disposed: includeDisposed,
      });
      setPreview(prev);
    } catch (err) {
      setError(mutationFailureMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const shareCsv = async () => {
    if (!preview) return;
    const enabledCols = preview.columns.filter((c) => preview.selected_columns.includes(c.key));
    const csv = formatPortfolioReportCsv(enabledCols, preview.rows);
    try {
      await Share.share({
        title: "CaseOps Matter Portfolio Report (CSV)",
        message: csv,
      });
      toast.show("Portfolio report ready to share.", "success");
    } catch {
      toast.show("Share cancelled.", "info");
    }
  };

  return (
    <SheetModal
      visible={visible}
      title="Matter Portfolio Report"
      subtitle="Toggle columns ON/OFF (saved to your profile) and preview or share formula-safe CSV."
      closeDisabled={savingCols}
      onClose={() => {
        if (!savingCols) onClose();
      }}
      testID="portfolio-report-sheet"
    >
      <FocusedInput
        testID="portfolio-report-query-input"
        label="Filter Matters"
        value={filterQ}
        onChangeText={setFilterQ}
        placeholder="Search by court, client, title, or matter code..."
      />

      <FilterChipRow
        value={statusFilter}
        onChange={setStatusFilter}
        options={[
          { value: "all", label: "All" },
          { value: "active", label: "Active" },
          { value: "intake", label: "Intake" },
          { value: "on_hold", label: "On Hold" },
          { value: "disposed", label: "Disposed" },
        ]}
      />

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingVertical: 4,
        }}
      >
        <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>Include disposed matters</Text>
        <Switch
          testID="portfolio-report-disposed-switch"
          value={includeDisposed}
          onValueChange={setIncludeDisposed}
          accessibilityLabel="Include disposed matters"
          accessibilityState={{ checked: includeDisposed }}
        />
      </View>

      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <ActionChip
          testID="portfolio-report-refresh-btn"
          label={loading ? "Loading..." : "Refresh Preview"}
          icon="refresh-outline"
          variant="primary"
          disabled={loading}
          onPress={refreshPreview}
        />
        <ActionChip
          testID="portfolio-report-share-btn"
          label="Share CSV"
          icon="share-outline"
          variant="secondary"
          disabled={!preview || preview.rows.length === 0}
          onPress={shareCsv}
        />
      </View>

      {error ? <InlineBanner tone="danger" message={error} /> : null}

      <SectionRule
        title={`Report Columns (${selectedCols.length} enabled)`}
      />
      {columnsState ? (
        <View style={{ gap: 6 }}>
          {columnsState.columns.map((col) => {
            const checked = selectedCols.includes(col.key);
            return (
              <View
                key={col.key}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  paddingVertical: 6,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.line,
                }}
              >
                <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>{col.label}</Text>
                <Switch
                  testID={`portfolio-col-switch-${col.key}`}
                  value={checked}
                  disabled={savingCols}
                  onValueChange={() => toggleColumn(col.key)}
                  accessibilityLabel={`Include ${col.label} column`}
                  accessibilityState={{ checked }}
                />
              </View>
            );
          })}
        </View>
      ) : (
        <SkeletonRows count={3} />
      )}

      <SectionRule title={`Live Preview (${preview?.total_rows ?? 0} rows)`} />
      {preview ? (
        preview.rows.length === 0 ? (
          <Empty title="No matching matters" message="Broaden your filters and refresh preview." />
        ) : (
          <View style={{ gap: 8 }}>
            {preview.rows.slice(0, 25).map((row, idx) => (
              <SurfaceCard key={`pr-${idx}`} testID={`portfolio-preview-row-${idx}`}>
                {preview.columns
                  .filter((c) => preview.selected_columns.includes(c.key))
                  .map((col) => (
                    <View
                      key={col.key}
                      style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}
                    >
                      <Text style={styles.muted}>{col.label}</Text>
                      <Text style={[styles.body, { flexShrink: 1, textAlign: "right" }]}>
                        {row[col.key] || "—"}
                      </Text>
                    </View>
                  ))}
              </SurfaceCard>
            ))}
          </View>
        )
      ) : null}
    </SheetModal>
  );
}

// ---------------------------------------------------------------------------
// 4. Custom Court-Wise Monitoring Cards Screen (MOM-002 + P2-003)
// ---------------------------------------------------------------------------

export function CourtMonitoringCardsScreen({
  dec22,
  capabilities,
  onOpenMattersQuery,
  backHandler,
}: {
  dec22: Dec22ParityRepository;
  capabilities: readonly string[];
  onOpenMattersQuery: (q: string) => void;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canWrite =
    capabilities.length === 0 || capabilities.includes("matters:write");
  const { resource, reload } = useResource("court-cards:list", (signal) =>
    dec22.listCourtCards(signal),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MatterCourtCard | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [courtName, setCourtName] = useState("");
  const [forumLevel, setForumLevel] = useState<
    "all" | "supreme_court" | "high_court" | "lower_court" | "tribunal" | "arbitration"
  >("all");
  const [practiceArea, setPracticeArea] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (createOpen) {
        if (busy) return true;
        setCreateOpen(false);
        return true;
      }
      if (reportOpen) {
        setReportOpen(false);
        return true;
      }
      if (deleteTarget) {
        if (busy) return true;
        setDeleteTarget(null);
        setDeleteError(null);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, createOpen, reportOpen, deleteTarget, busy]);

  const handleCreate = async () => {
    if (busy) return;
    const tErr = meaningfulTextError(title, "Card title", 2);
    if (tErr) {
      setFormError(tErr);
      return;
    }
    if (!courtName.trim() && forumLevel === "all" && !practiceArea.trim()) {
      setFormError("Provide at least one court, forum level, or practice area.");
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      await dec22.createCourtCard({
        title: title.trim(),
        court_name: courtName.trim() || null,
        forum_level: forumLevel === "all" ? null : forumLevel,
        practice_area: practiceArea.trim() || null,
      });
      setTitle("");
      setCourtName("");
      setForumLevel("all");
      setPracticeArea("");
      setCreateOpen(false);
      toast.show("Court monitoring card pinned.", "success");
      reload();
    } catch (err) {
      setFormError(mutationFailureMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await dec22.deleteCourtCard(deleteTarget.id);
      setDeleteTarget(null);
      setDeleteError(null);
      toast.show("Court card removed.", "success");
      reload();
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setDeleteError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      testID="court-cards-screen"
      style={styles.fill}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={resource.state === "loading"} onRefresh={reload} />
      }
    >
      <RegisterHeader
        eyebrow="Portfolio Watch"
        title="Court Monitoring & Reports"
        subtitle="Pin custom court, forum, or practice cards with live actor-visible docket counts."
        action={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <ActionChip
              testID="court-cards-report-btn"
              label="Report"
              icon="stats-chart-outline"
              variant="secondary"
              onPress={() => setReportOpen(true)}
            />
            {canWrite ? (
              <ActionChip
                testID="court-cards-add-btn"
                label="Pin Card"
                icon="add-outline"
                variant="primary"
                onPress={() => {
                  setFormError(null);
                  setCreateOpen(true);
                }}
              />
            ) : null}
          </View>
        }
      />

      <ResourceView resource={resource} reload={reload}>
        {(data) => (
          <View style={{ gap: 12 }}>
            {data.cards.length === 0 ? (
              <Empty
                title="No pinned court cards"
                message="Pin a High Court, Tribunal, or practice area card to track live Pending, Disposed, and Intake counts."
              />
            ) : (
              data.cards.map((card) => (
                <SurfaceCard key={card.id} testID={`court-card-${card.id}`}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <Text style={styles.heading}>{card.title}</Text>
                      <Text style={styles.muted}>
                        {[
                          card.court_name,
                          card.forum_level ? formatEnumLabel(card.forum_level) : null,
                          card.practice_area,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </View>
                    {canWrite ? (
                      <ActionChip
                        testID={`court-card-delete-${card.id}`}
                        label="Remove"
                        icon="trash-outline"
                        variant="danger"
                        onPress={() => {
                          setDeleteError(null);
                          setDeleteTarget(card);
                        }}
                      />
                    ) : null}
                  </View>
                  <CounterStrip
                    items={[
                      { key: "pending", label: "Pending", value: card.pending_count, tone: "warning" },
                      { key: "disposed", label: "Disposed", value: card.disposed_count, tone: "success" },
                      { key: "intake", label: "Intake", value: card.intake_count, tone: "info" },
                      { key: "total", label: "Total", value: card.total_count },
                    ]}
                  />
                  <ActionChip
                    testID={`court-card-drill-${card.id}`}
                    label="View Matching Matters"
                    icon="briefcase-outline"
                    variant="outline"
                    onPress={() =>
                      onOpenMattersQuery(
                        card.court_name?.trim() ||
                          card.practice_area?.trim() ||
                          (card.forum_level ? formatEnumLabel(card.forum_level) : ""),
                      )
                    }
                  />
                </SurfaceCard>
              ))
            )}
          </View>
        )}
      </ResourceView>

      <SheetModal
        visible={createOpen}
        title="Pin Court Monitoring Card"
        subtitle="Track live actor-visible Pending, Disposed, and Intake counts."
        closeDisabled={busy}
        onClose={() => {
          if (!busy) setCreateOpen(false);
        }}
        testID="court-card-create-sheet"
      >
        <FocusedInput
          testID="court-card-title-input"
          label="Card Title"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Delhi HC Commercial Matters"
        />
        <FocusedInput
          testID="court-card-court-input"
          label="Court / Tribunal (optional)"
          value={courtName}
          onChangeText={setCourtName}
          placeholder="e.g. Delhi High Court"
        />
        {resource.state === "ready" && resource.data.available_courts.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {resource.data.available_courts.slice(0, 6).map((c) => (
              <ActionChip
                key={c}
                label={c}
                variant={courtName === c ? "selected" : "outline"}
                onPress={() => {
                  setCourtName(c);
                  if (!title.trim()) setTitle(c);
                }}
              />
            ))}
          </View>
        ) : null}
        <Text style={styles.fieldLabel}>Forum Level (optional)</Text>
        <FilterChipRow
          value={forumLevel}
          onChange={setForumLevel}
          options={[
            { value: "all", label: "Any" },
            { value: "supreme_court", label: "Supreme Court" },
            { value: "high_court", label: "High Court" },
            { value: "tribunal", label: "Tribunal" },
            { value: "lower_court", label: "District" },
            { value: "arbitration", label: "Arbitration" },
          ]}
        />
        <FocusedInput
          testID="court-card-practice-input"
          label="Practice Area (optional)"
          value={practiceArea}
          onChangeText={setPracticeArea}
          placeholder="e.g. Commercial, IP, Insolvency"
        />
        {formError ? <InlineBanner tone="danger" message={formError} /> : null}
        <ActionChip
          testID="court-card-submit-btn"
          label={busy ? "Pinning..." : "Pin Court Card"}
          icon="checkmark-outline"
          variant="primary"
          disabled={busy}
          fullWidth
          onPress={handleCreate}
        />
      </SheetModal>

      <ConfirmSheet
        visible={Boolean(deleteTarget)}
        title="Remove court card?"
        message={`Remove "${deleteTarget?.title ?? ""}" from your monitoring dashboard? Underlying matters are not affected.`}
        confirmLabel="Remove Card"
        destructive
        busy={busy}
        error={deleteError}
        onConfirm={handleDelete}
        onCancel={() => {
          if (!busy) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        testID="court-card-delete-confirm"
      />

      <PortfolioReportSheet
        visible={reportOpen}
        dec22={dec22}
        onClose={() => setReportOpen(false)}
      />
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// 5. Cross-India Related Matters Search & Court Registry (MOM-004, ENH-001)
// ---------------------------------------------------------------------------

export function RelatedMattersSearchScreen({
  dec22,
  capabilities,
  onOpenMatter,
}: {
  dec22: Dec22ParityRepository;
  capabilities: readonly string[];
  onOpenMatter: (matter: MatterRef) => void;
}) {
  const toast = useToast();
  const canCreate =
    capabilities.length === 0 ||
    capabilities.includes("matters:create") ||
    capabilities.includes("matters:write");
  const registryRes = useResource("related-matters:registry", (signal) =>
    dec22.getCourtRegistry({}, signal),
  );

  const [hierarchy, setHierarchy] = useState<string>("all");
  const [stateName, setStateName] = useState<string>("all");
  const [courtName, setCourtName] = useState<string>("");
  const [benchName, setBenchName] = useState<string>("");
  const [caseType, setCaseType] = useState<string>("");
  const [stateFilter, setStateFilter] = useState("");
  const [courtFilter, setCourtFilter] = useState("");
  const [caseTypeFilter, setCaseTypeFilter] = useState("");
  const [q, setQ] = useState("");
  const [partyName, setPartyName] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [caseYear, setCaseYear] = useState("");
  const [cnrNumber, setCnrNumber] = useState("");
  const [activeBucket, setActiveBucket] = useState<"workspace" | "tracked" | "indian">("indian");
  const [results, setResults] = useState<RelatedMattersSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [importingKey, setImportingKey] = useState<string | null>(null);

  const visibleStates = useMemo(() => {
    if (registryRes.resource.state !== "ready") return [];
    const term = stateFilter.trim().toLowerCase();
    const list = term
      ? registryRes.resource.data.states.filter((s) => s.toLowerCase().includes(term))
      : registryRes.resource.data.states;
    if (stateName !== "all" && !list.includes(stateName)) {
      return [stateName, ...list];
    }
    return list;
  }, [registryRes.resource, stateFilter, stateName]);

  const filteredCourts = useMemo(() => {
    if (registryRes.resource.state !== "ready") return [];
    return registryRes.resource.data.courts.filter((c) => {
      if (hierarchy !== "all" && c.forum_hierarchy !== hierarchy) return false;
      if (stateName !== "all" && c.state !== stateName) return false;
      return true;
    });
  }, [registryRes.resource, hierarchy, stateName]);

  const visibleCourts = useMemo(() => {
    const term = courtFilter.trim().toLowerCase();
    const list = term
      ? filteredCourts.filter((c) => c.court_name.toLowerCase().includes(term))
      : filteredCourts;
    if (courtName && !list.some((c) => c.court_name === courtName)) {
      const selected = filteredCourts.find((c) => c.court_name === courtName);
      if (selected) return [selected, ...list];
    }
    return list;
  }, [filteredCourts, courtFilter, courtName]);

  const selectedCourt = useMemo(
    () => filteredCourts.find((c) => c.court_name === courtName) ?? null,
    [filteredCourts, courtName],
  );

  const visibleCaseTypes = useMemo(() => {
    if (!selectedCourt) return [];
    const term = caseTypeFilter.trim().toLowerCase();
    const list = term
      ? selectedCourt.case_types.filter((ct) => ct.toLowerCase().includes(term))
      : selectedCourt.case_types;
    if (caseType && !list.includes(caseType)) {
      return [caseType, ...list];
    }
    return list;
  }, [selectedCourt, caseTypeFilter, caseType]);

  const runSearch = async () => {
    if (searching) return;
    const validationErr = validateRelatedMattersSearchInput({
      q,
      court_name: courtName,
      case_type: caseType,
      case_number: caseNumber,
      case_year: caseYear,
      cnr_number: cnrNumber,
      party_name: partyName,
    });
    if (validationErr) {
      setSearchError(validationErr);
      return;
    }
    setSearchError(null);
    setSearching(true);
    try {
      const res = await dec22.searchRelatedMatters({
        q: q.trim() || undefined,
        forum_hierarchy: hierarchy === "all" ? undefined : hierarchy,
        state: stateName === "all" ? undefined : stateName,
        court_name: courtName.trim() || undefined,
        bench_name: benchName.trim() || undefined,
        case_type: caseType.trim() || undefined,
        case_number: caseNumber.trim() || undefined,
        case_year: caseYear.trim() || undefined,
        cnr_number: cnrNumber.trim() || undefined,
        party_name: partyName.trim() || undefined,
      });
      setResults(res);
      if (res.indian_court_records.length > 0) setActiveBucket("indian");
      else if (res.workspace_matters.length > 0) setActiveBucket("workspace");
      else if (res.tracked_cases.length > 0) setActiveBucket("tracked");
    } catch (err) {
      setSearchError(mutationFailureMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const handleImportRecord = async (
    rec: RelatedIndianCourtRecord,
    refreshExisting = false,
    idx = 0,
  ) => {
    if (importingKey !== null) return;
    const key = `${rec.cnr_number || rec.case_number || rec.title}:${idx}:${refreshExisting}`;
    setImportingKey(key);
    try {
      const imported = await dec22.importExternalCase({
        title: rec.title,
        court_name: rec.court_name,
        forum_level: rec.forum_level,
        bench_name: rec.bench_name,
        case_type: rec.case_type,
        case_number: rec.case_number,
        case_year: rec.case_year,
        filing_number: rec.filing_number,
        cnr_number: rec.cnr_number,
        petitioner: rec.petitioner,
        respondent: rec.respondent,
        judge_name: rec.judge_name,
        courtroom: rec.courtroom,
        status: rec.status,
        filing_date: rec.filing_date,
        next_hearing_on: rec.next_hearing_on,
        source_name: rec.source,
        source_url: rec.source_url,
        refresh_existing: refreshExisting,
      });
      toast.show(imported.message, "success");
      onOpenMatter({
        id: imported.matter_id,
        matter_code: imported.matter_code,
        title: imported.matter_title,
      });
    } catch (err) {
      toast.show(mutationFailureMessage(err), "danger");
    } finally {
      setImportingKey(null);
    }
  };

  return (
    <ScrollView
      testID="related-matters-screen"
      style={styles.fill}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <RegisterHeader
        eyebrow="Cross-India Registry"
        title="Related Matters Search"
        subtitle="Search workspace matters, tracked eCourts cases, and indexed Indian court records."
      />

      <SurfaceCard>
        <SearchBar
          testID="related-search-q-input"
          value={q}
          onChangeText={setQ}
          onSubmit={() => void runSearch()}
          onClear={() => setQ("")}
          placeholder="Party, case title, keyword, or citation..."
        />

        {registryRes.resource.state === "ready" ? (
          <View style={{ gap: 8 }}>
            <Text style={styles.fieldLabel}>Court Hierarchy</Text>
            <FilterChipRow
              testID="related-hierarchy-chips"
              value={hierarchy}
              onChange={(next) => {
                setHierarchy(next);
                setStateName("all");
                setCourtName("");
                setBenchName("");
                setCaseType("");
                setCourtFilter("");
                setCaseTypeFilter("");
              }}
              options={[
                { value: "all", label: "All Forums" },
                ...registryRes.resource.data.hierarchies.map((h) => ({
                  value: h.value,
                  label: h.label,
                })),
              ]}
            />

            {registryRes.resource.data.states.length > 0 ? (
              <>
                <Text style={styles.fieldLabel}>State / UT</Text>
                {registryRes.resource.data.states.length > 12 ? (
                  <FocusedInput
                    label="Filter State / UT"
                    value={stateFilter}
                    onChangeText={setStateFilter}
                    placeholder="Type state or UT name (e.g. Maharashtra, Tamil Nadu)..."
                  />
                ) : null}
                <FilterChipRow
                  testID="related-state-chips"
                  value={stateName}
                  onChange={(next) => {
                    setStateName(next);
                    setCourtName("");
                    setBenchName("");
                    setCaseType("");
                    setCourtFilter("");
                    setCaseTypeFilter("");
                  }}
                  options={[
                    { value: "all", label: "All States" },
                    ...visibleStates.map((s) => ({
                      value: s,
                      label: s,
                    })),
                  ]}
                />
              </>
            ) : null}

            {filteredCourts.length > 0 ? (
              <>
                <Text style={styles.fieldLabel}>Court / Tribunal</Text>
                {filteredCourts.length > 12 ? (
                  <FocusedInput
                    label="Filter Court / Tribunal"
                    value={courtFilter}
                    onChangeText={setCourtFilter}
                    placeholder="Type court or tribunal name..."
                  />
                ) : null}
                <FilterChipRow
                  testID="related-court-chips"
                  value={courtName || "__any__"}
                  onChange={(next) => {
                    setCourtName(next === "__any__" ? "" : next);
                    setBenchName("");
                    setCaseType("");
                    setCaseTypeFilter("");
                  }}
                  options={[
                    { value: "__any__", label: "Any Court" },
                    ...visibleCourts.map((c) => ({
                      value: c.court_name,
                      label: c.court_name,
                    })),
                  ]}
                />
              </>
            ) : null}

            {selectedCourt && selectedCourt.benches.length > 0 ? (
              <>
                <Text style={styles.fieldLabel}>Bench / Seat</Text>
                <FilterChipRow
                  value={benchName || "__any__"}
                  onChange={(next) => setBenchName(next === "__any__" ? "" : next)}
                  options={[
                    { value: "__any__", label: "Any Bench" },
                    ...selectedCourt.benches.map((b) => ({ value: b, label: b })),
                  ]}
                />
              </>
            ) : null}

            {selectedCourt && selectedCourt.case_types.length > 0 ? (
              <>
                <Text style={styles.fieldLabel}>Case Type</Text>
                {selectedCourt.case_types.length > 10 ? (
                  <FocusedInput
                    label="Filter Case Type"
                    value={caseTypeFilter}
                    onChangeText={setCaseTypeFilter}
                    placeholder="Type case type (e.g. WP, CS, CRL)..."
                  />
                ) : null}
                <FilterChipRow
                  value={caseType || "__any__"}
                  onChange={(next) => setCaseType(next === "__any__" ? "" : next)}
                  options={[
                    { value: "__any__", label: "Any Type" },
                    ...visibleCaseTypes.map((ct) => ({
                      value: ct,
                      label: ct,
                    })),
                  ]}
                />
              </>
            ) : null}
          </View>
        ) : null}

        <FocusedInput
          testID="related-party-input"
          label="Party Name"
          value={partyName}
          onChangeText={setPartyName}
          placeholder="Petitioner or respondent"
        />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 2 }}>
            <FocusedInput
              testID="related-caseno-input"
              label="Case Number"
              value={caseNumber}
              onChangeText={setCaseNumber}
              placeholder="e.g. CS(COMM) 412"
            />
          </View>
          <View style={{ flex: 1 }}>
            <FocusedInput
              testID="related-year-input"
              label="Year"
              value={caseYear}
              onChangeText={setCaseYear}
              placeholder="2026"
              keyboardType="numeric"
            />
          </View>
        </View>
        <FocusedInput
          testID="related-cnr-input"
          label="CNR Number"
          value={cnrNumber}
          onChangeText={setCnrNumber}
          placeholder="16-character CNR"
          autoCapitalize="characters"
        />

        {searchError ? <InlineBanner tone="danger" message={searchError} /> : null}

        <ActionChip
          testID="related-search-submit-btn"
          label={searching ? "Searching..." : "Search Across Courts"}
          icon="search-outline"
          variant="primary"
          disabled={searching}
          fullWidth
          onPress={runSearch}
        />
      </SurfaceCard>

      {results ? (
        <View style={{ gap: 12 }}>
          {results.ecourts_portal_note ? (
            <InlineBanner
              tone={results.requires_manual_portal ? "warning" : "info"}
              title={results.connector_name || "Official Court Portal Status"}
              message={results.ecourts_portal_note}
              actionLabel={results.official_portal_url ? "Open Official Portal" : undefined}
              onAction={
                results.official_portal_url
                  ? () => openVerifiedHttpsUrl(results.official_portal_url, toast)
                  : undefined
              }
            />
          ) : null}

          <HorizontalTabStrip
            value={activeBucket}
            onChange={setActiveBucket}
            tabs={[
              {
                value: "indian",
                label: "Court Records",
                count: results.indian_court_records.length,
              },
              {
                value: "workspace",
                label: "Workspace",
                count: results.workspace_matters.length,
              },
              {
                value: "tracked",
                label: "Tracked",
                count: results.tracked_cases.length,
              },
            ]}
          />

          {activeBucket === "workspace" ? (
            results.workspace_matters.length === 0 ? (
              <Empty title="No workspace matches" message="Try broadening your search terms." />
            ) : (
              results.workspace_matters.map((m) => (
                <SurfaceCard
                  key={m.matter_id}
                  testID={`related-workspace-${m.matter_id}`}
                  onPress={() =>
                    onOpenMatter({
                      id: m.matter_id,
                      matter_code: m.matter_code,
                      title: m.title,
                    })
                  }
                >
                  <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                    <StatusMarker status="active" label={m.matter_code} />
                    <StatusMarker status={m.status} label={formatEnumLabel(m.status)} />
                  </View>
                  <Text style={styles.heading}>{m.title}</Text>
                  <Text style={styles.muted}>
                    {[m.court_name, m.case_number, m.match_reason].filter(Boolean).join(" · ")}
                  </Text>
                </SurfaceCard>
              ))
            )
          ) : null}

          {activeBucket === "tracked" ? (
            results.tracked_cases.length === 0 ? (
              <Empty title="No tracked eCourts cases" message="Bookmark cases in Case Tracking to monitor them." />
            ) : (
              results.tracked_cases.map((tc) => (
                <SurfaceCard key={tc.tracked_case_id} testID={`related-tracked-${tc.tracked_case_id}`}>
                  <Text style={styles.heading}>{tc.case_title}</Text>
                  <Text style={styles.muted}>
                    {[
                      tc.court_name,
                      tc.case_number,
                      tc.cnr_number ? `CNR ${tc.cnr_number}` : null,
                      tc.current_status ? formatEnumLabel(tc.current_status) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {tc.linked_matter_id ? (
                    <ActionChip
                      label="Open Linked Matter"
                      icon="briefcase-outline"
                      variant="secondary"
                      onPress={() =>
                        onOpenMatter({
                          id: tc.linked_matter_id!,
                          matter_code: tc.case_number ?? "",
                          title: tc.case_title,
                        })
                      }
                    />
                  ) : null}
                </SurfaceCard>
              ))
            )
          ) : null}

          {activeBucket === "indian" ? (
            results.indian_court_records.length === 0 ? (
              <Empty
                title="No indexed court records"
                message="Use the official court portal link above when live CAPTCHA verification is required."
              />
            ) : (
              results.indian_court_records.map((rec, idx) => {
                const baseKey = `${rec.cnr_number || rec.case_number || rec.title}:${idx}`;
                const isImporting = importingKey === `${baseKey}:false`;
                const isRefreshing = importingKey === `${baseKey}:true`;
                return (
                <SurfaceCard key={`icr-${idx}`} testID={`related-indian-${idx}`}>
                  <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                    <StatusMarker status="info" label={rec.court_name} />
                    {rec.status ? <StatusMarker status={rec.status} /> : null}
                    {rec.is_duplicate_in_workspace ? (
                      <StatusMarker status="completed" label="Already in Workspace" />
                    ) : null}
                  </View>
                  <Text style={styles.heading}>{rec.title}</Text>
                  <Text style={styles.muted}>
                    {[
                      rec.case_number,
                      rec.cnr_number ? `CNR ${rec.cnr_number}` : null,
                      rec.judge_name,
                      rec.next_hearing_on ? `Next ${formatShortDate(rec.next_hearing_on)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {rec.summary ? (
                    <Text style={styles.body} numberOfLines={3}>
                      {rec.summary}
                    </Text>
                  ) : null}
                  <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
                    {rec.is_duplicate_in_workspace && rec.existing_matter_id ? (
                      <>
                        <ActionChip
                          testID={`related-open-existing-${idx}`}
                          label={`Open ${rec.existing_matter_code || "Matter"}`}
                          icon="briefcase-outline"
                          variant="primary"
                          onPress={() =>
                            onOpenMatter({
                              id: rec.existing_matter_id!,
                              matter_code: rec.existing_matter_code ?? "",
                              title: rec.title,
                            })
                          }
                        />
                        {canCreate ? (
                          <ActionChip
                            testID={`related-refresh-source-${idx}`}
                            label={isRefreshing ? "Refreshing..." : "Refresh from Source"}
                            icon="refresh-outline"
                            disabled={importingKey !== null}
                            onPress={() => void handleImportRecord(rec, true, idx)}
                          />
                        ) : null}
                      </>
                    ) : canCreate ? (
                      <ActionChip
                        testID={`related-import-btn-${idx}`}
                        label={isImporting ? "Importing..." : "Add to Workspace"}
                        icon="add-outline"
                        variant="primary"
                        disabled={importingKey !== null}
                        onPress={() => void handleImportRecord(rec, false, idx)}
                      />
                    ) : null}
                    {rec.source_url ? (
                      <ActionChip
                        label="Official Source"
                        icon="open-outline"
                        variant="ghost"
                        onPress={() => openVerifiedHttpsUrl(rec.source_url, toast)}
                      />
                    ) : null}
                  </View>
                </SurfaceCard>
                );
              })
            )
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// 6. Hearing VC Link Badge, Resolution & Admin VC Registry (MOM-005, ENH-003)
// ---------------------------------------------------------------------------

export function HearingVcLinkPanel({
  dec22,
  courtName,
  benchName,
  courtroomNumber,
  hearingDate,
  hearingMeetingUrl,
  canManage = false,
}: {
  dec22: Dec22ParityRepository;
  courtName?: string | null;
  benchName?: string | null;
  courtroomNumber?: string | null;
  hearingDate?: string | null;
  hearingMeetingUrl?: string | null;
  canManage?: boolean;
}) {
  const toast = useToast();
  const [manageOpen, setManageOpen] = useState(false);
  const [urlInput, setUrlInput] = useState(hearingMeetingUrl ?? "");
  const [meetingIdInput, setMeetingIdInput] = useState("");
  const [instructionsInput, setInstructionsInput] = useState("");
  const [sourceUrlInput, setSourceUrlInput] = useState("");
  const [verifiedFlag, setVerifiedFlag] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const enabled = Boolean(courtName?.trim() || hearingMeetingUrl?.trim());
  const key = `vc-resolve:${courtName ?? ""}:${benchName ?? ""}:${courtroomNumber ?? ""}:${hearingDate ?? ""}:${hearingMeetingUrl ?? ""}`;
  const { resource, reload } = useResource(
    key,
    (signal) =>
      dec22.resolveVcLink(
        {
          court_name: courtName,
          bench_name: benchName,
          courtroom_number: courtroomNumber,
          hearing_date: hearingDate,
          hearing_meeting_url: hearingMeetingUrl,
        },
        signal,
      ),
    enabled,
  );

  if (!enabled) return null;

  const ep: CourtVcEndpoint | null = resource.state === "ready" ? resource.data : null;
  const fallbackJoinUrl = safeHttpsUrl(hearingMeetingUrl);

  const handleSaveVc = async () => {
    if (saving) return;
    const err = validateVcMeetingUrl(urlInput);
    if (err || !urlInput.trim()) {
      setSaveError(err || "Enter a valid https:// VC meeting URL.");
      return;
    }
    const trimmedSource = sourceUrlInput.trim();
    if (trimmedSource && !safeHttpsUrl(trimmedSource)) {
      setSaveError("Official source notice URL must be a valid https:// address.");
      return;
    }
    setSaveError(null);
    setSaving(true);
    try {
      await dec22.saveVcLink({
        court_name: courtName?.trim() || "Court",
        bench_name: benchName?.trim() || null,
        courtroom_number: courtroomNumber?.trim() || null,
        meeting_url: urlInput.trim(),
        meeting_id: meetingIdInput.trim() || null,
        access_instructions: instructionsInput.trim() || null,
        source_url: trimmedSource || null,
        verified: verifiedFlag,
      });
      setManageOpen(false);
      toast.show("Courtroom VC link saved.", "success");
      reload();
    } catch (e) {
      setSaveError(mutationFailureMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View testID="hearing-vc-link-panel" style={{ gap: 8 }}>
      {ep ? (
        <SurfaceCard
          accentColor={ep.needs_verification_warning ? colors.warning : colors.success}
          padding={12}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <ChamberIcon name="videocam-outline" size={16} color={colors.brand} />
            <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]}>
              {ep.platform_name}
            </Text>
            <StatusMarker
              status={ep.verification_status === "verified" ? "verified" : "warning"}
              label={formatEnumLabel(ep.verification_status)}
            />
          </View>
          {ep.needs_verification_warning ? (
            <InlineBanner
              tone="warning"
              message={ep.warning_message || "Verify before joining — link may have changed."}
            />
          ) : null}
          {ep.meeting_id ? (
            <Text style={styles.mono}>Meeting ID: {ep.meeting_id}</Text>
          ) : null}
          {ep.access_instructions ? (
            <Text style={styles.muted}>{ep.access_instructions}</Text>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {ep.meeting_url ? (
              <ActionChip
                testID="vc-join-btn"
                label={ep.action_label || "Join virtual hearing"}
                icon="videocam-outline"
                variant="primary"
                onPress={() => openVerifiedHttpsUrl(ep.meeting_url, toast)}
              />
            ) : null}
            {ep.source_url ? (
              <ActionChip
                testID="vc-source-btn"
                label="Official Source"
                icon="open-outline"
                variant="outline"
                onPress={() => openVerifiedHttpsUrl(ep.source_url, toast)}
              />
            ) : null}
            {canManage ? (
              <ActionChip
                testID="vc-manage-btn"
                label="Manage VC Link"
                icon="create-outline"
                variant="secondary"
                onPress={() => {
                  setUrlInput(ep.meeting_url ?? hearingMeetingUrl ?? "");
                  setMeetingIdInput(ep.meeting_id ?? "");
                  setInstructionsInput(ep.access_instructions ?? "");
                  setSourceUrlInput(ep.source_url ?? "");
                  setVerifiedFlag(ep.verification_status === "verified");
                  setSaveError(null);
                  setManageOpen(true);
                }}
              />
            ) : null}
          </View>
        </SurfaceCard>
      ) : resource.state === "error" ? (
        <SurfaceCard accentColor={colors.warning} padding={12}>
          <InlineBanner
            testID="vc-resolve-error"
            tone="danger"
            title={resource.error.title}
            message={resource.error.message}
            actionLabel="Retry"
            onAction={reload}
          />
          {fallbackJoinUrl || canManage ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {fallbackJoinUrl ? (
                <ActionChip
                  testID="vc-fallback-join-btn"
                  label="Join virtual hearing"
                  icon="videocam-outline"
                  variant="primary"
                  onPress={() => openVerifiedHttpsUrl(fallbackJoinUrl, toast)}
                />
              ) : null}
              {canManage ? (
                <ActionChip
                  testID="vc-manage-btn"
                  label="Manage VC Link"
                  icon="create-outline"
                  variant="secondary"
                  onPress={() => {
                    setUrlInput(hearingMeetingUrl ?? "");
                    setMeetingIdInput("");
                    setInstructionsInput("");
                    setSourceUrlInput("");
                    setVerifiedFlag(false);
                    setSaveError(null);
                    setManageOpen(true);
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </SurfaceCard>
      ) : null}

      <SheetModal
        visible={manageOpen}
        title="Manage Courtroom VC Link"
        subtitle={`${courtName || "Court"}${courtroomNumber ? ` · ${courtroomNumber}` : ""}`}
        closeDisabled={saving}
        onClose={() => {
          if (!saving) setManageOpen(false);
        }}
        testID="vc-manage-sheet"
      >
        <FocusedInput
          testID="vc-url-input"
          label="HTTPS Meeting URL"
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="https://delhihighcourt.webex.com/meet/..."
          autoCapitalize="none"
        />
        <FocusedInput
          label="Meeting ID / Passcode (optional)"
          value={meetingIdInput}
          onChangeText={setMeetingIdInput}
          placeholder="e.g. 2514 889 1200"
        />
        <FocusedInput
          label="Access Instructions (optional)"
          value={instructionsInput}
          onChangeText={setInstructionsInput}
          placeholder="Join 10 minutes before item call..."
          multiline
          minHeight={72}
        />
        <FocusedInput
          testID="vc-source-url-input"
          label="Official Source Notice URL (optional https://)"
          value={sourceUrlInput}
          onChangeText={setSourceUrlInput}
          placeholder="https://delhihighcourt.nic.in/..."
          autoCapitalize="none"
        />
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>Mark as verified from official circular</Text>
          <Switch
            testID="vc-verified-switch"
            value={verifiedFlag}
            onValueChange={setVerifiedFlag}
            accessibilityLabel="Mark VC link as verified"
            accessibilityState={{ checked: verifiedFlag }}
          />
        </View>
        {saveError ? <InlineBanner tone="danger" message={saveError} /> : null}
        <ActionChip
          testID="vc-save-btn"
          label={saving ? "Saving..." : "Save & Supersede Link"}
          icon="checkmark-outline"
          variant="primary"
          disabled={saving}
          fullWidth
          onPress={handleSaveVc}
        />
      </SheetModal>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 7. Official Court Cause-List Sync, Ingest & Override Sheet (ENH-004)
// ---------------------------------------------------------------------------

export function OfficialCauseListSheet({
  visible,
  dec22,
  asyncJobs,
  listingDate,
  defaultCourt = "",
  canWrite,
  onClose,
  onUpdated,
}: {
  visible: boolean;
  dec22: Dec22ParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  listingDate: string;
  defaultCourt?: string;
  canWrite: boolean;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<"snapshots" | "ingest">("snapshots");
  const [courtName, setCourtName] = useState(defaultCourt);
  const [listType, setListType] = useState<OfficialCauseListType>("daily");
  const [ingestCaseNumber, setIngestCaseNumber] = useState("");
  const [ingestCnr, setIngestCnr] = useState("");
  const [ingestCourtNo, setIngestCourtNo] = useState("");
  const [ingestItemNo, setIngestItemNo] = useState("");
  const [ingestJudge, setIngestJudge] = useState("");
  const [overrideEntry, setOverrideEntry] = useState<OfficialCauseListEntry | null>(null);
  const [ovCourtNo, setOvCourtNo] = useState("");
  const [ovItemNo, setOvItemNo] = useState("");
  const [ovJudge, setOvJudge] = useState("");
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const wasVisibleRef = useRef(false);

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setCourtName(defaultCourt);
      setOverrideEntry(null);
      setErrMsg(null);
      setTab("snapshots");
    }
    wasVisibleRef.current = visible;
  }, [visible, defaultCourt]);

  useEffect(() => {
    setOverrideEntry(null);
    setErrMsg(null);
  }, [listingDate]);

  const debouncedCourtName = useDebouncedValue(courtName.trim(), 300);

  const snapsRes = useResource(
    `official-causelist:${listingDate}:${debouncedCourtName}`,
    (signal) =>
      dec22.listOfficialCauseLists(
        {
          date_from: listingDate,
          date_to: listingDate,
          court_name: debouncedCourtName || undefined,
          include_history: true,
        },
        signal,
      ),
    visible,
  );

  const syncJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume:
      asyncJobs && visible ? { kind: "official_cause_list_sync" } : undefined,
    onCompleted: (done) => {
      const detail =
        done.result && typeof done.result.status_detail === "string"
          ? done.result.status_detail
          : `Checked ${courtName.trim() || "official court portal"}.`;
      toast.show(detail, "info");
      snapsRes.reload();
      onUpdated();
    },
  });

  const syncing = busy || syncJob.submitting || syncJob.isActive;
  const mutating = busy || syncJob.submitting;

  const handleSync = async () => {
    if (courtName.trim().length < 2) {
      setErrMsg("Enter a court name to check official cause list.");
      return;
    }
    if (syncing) return;
    setErrMsg(null);
    const req = {
      court_name: courtName.trim(),
      listing_date: listingDate,
      list_type: listType,
    };
    if (asyncJobs) {
      await syncJob.start((r) => r.enqueueOfficialCauseListSync(req));
      return;
    }
    setBusy(true);
    try {
      const snap = await dec22.syncOfficialCauseList(req);
      toast.show(
        snap.status_detail || `Checked ${snap.court_name} (${formatEnumLabel(snap.connector_status)}).`,
        "info",
      );
      snapsRes.reload();
      onUpdated();
    } catch (err) {
      setErrMsg(mutationFailureMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleIngest = async () => {
    if (busy) return;
    if (courtName.trim().length < 2) {
      setErrMsg("Court name is required.");
      return;
    }
    if (!ingestCaseNumber.trim() && !ingestCnr.trim()) {
      setErrMsg("Enter a case number or CNR for the cause-list entry.");
      return;
    }
    setErrMsg(null);
    setBusy(true);
    try {
      await dec22.ingestOfficialCauseList({
        court_name: courtName.trim(),
        listing_date: listingDate,
        list_type: listType,
        entries: [
          {
            case_number: ingestCaseNumber.trim() || null,
            cnr_number: ingestCnr.trim() || null,
            court_number: ingestCourtNo.trim() || null,
            item_number: ingestItemNo.trim() || null,
            judge_name: ingestJudge.trim() || null,
          },
        ],
      });
      setIngestCaseNumber("");
      setIngestCnr("");
      setIngestCourtNo("");
      setIngestItemNo("");
      setIngestJudge("");
      setTab("snapshots");
      toast.show("Official cause-list version ingested.", "success");
      snapsRes.reload();
      onUpdated();
    } catch (err) {
      setErrMsg(mutationFailureMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOverride = async () => {
    if (!overrideEntry || busy) return;
    setErrMsg(null);
    setBusy(true);
    try {
      await dec22.overrideOfficialCauseListEntry(overrideEntry.id, {
        court_number: ovCourtNo.trim() || null,
        item_number: ovItemNo.trim() || null,
        judge_name: ovJudge.trim() || null,
      });
      setOverrideEntry(null);
      toast.show("Cause-list entry override saved.", "success");
      snapsRes.reload();
      onUpdated();
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setErrMsg(msg);
      toast.show(msg, "danger");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal
      visible={visible}
      title="Official Court Cause List"
      subtitle={`Date ${formatShortDate(listingDate)} · Versioned snapshots & auditable overrides`}
      closeDisabled={mutating}
      onClose={() => {
        if (!mutating) onClose();
      }}
      testID="official-cause-list-sheet"
    >
      <FocusedInput
        testID="official-cl-court-input"
        label="Court Name"
        value={courtName}
        onChangeText={setCourtName}
        placeholder="e.g. Delhi High Court"
      />
      <FilterChipRow
        value={listType}
        onChange={setListType}
        options={[
          { value: "daily", label: "Daily" },
          { value: "supplementary", label: "Supplementary" },
          { value: "urgent", label: "Urgent" },
          { value: "advance", label: "Advance" },
          { value: "revised", label: "Revised" },
        ]}
      />

      {canWrite ? (
        <ActionChip
          testID="official-cl-sync-btn"
          label={syncing ? "Checking..." : "Check Official Portal"}
          icon="refresh-outline"
          variant="primary"
          disabled={syncing}
          fullWidth
          onPress={handleSync}
        />
      ) : null}

      <AsyncJobBanner
        testID="official-cl-async-job-banner"
        subjectLabel="Cause list sync"
        job={syncJob.job}
        submitting={syncJob.submitting}
        cancelling={syncJob.cancelling}
        elapsedSeconds={syncJob.elapsedSeconds}
        error={syncJob.error}
        pollWarning={syncJob.pollWarning}
        onCancel={() => void syncJob.cancel()}
        onRefreshStatus={() => void syncJob.refresh()}
        onRefreshSaved={() => {
          syncJob.reset();
          snapsRes.reload();
        }}
        onRetry={() => void handleSync()}
        onDismiss={syncJob.reset}
      />

      {errMsg ? <InlineBanner tone="danger" message={errMsg} /> : null}

      <HorizontalTabStrip
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "snapshots", label: "Snapshots" },
          ...(canWrite ? [{ value: "ingest" as const, label: "Ingest Entry" }] : []),
        ]}
      />

      {tab === "ingest" && canWrite ? (
        <View style={{ gap: 8 }}>
          <FocusedInput
            testID="official-cl-ingest-caseno"
            label="Case Number"
            value={ingestCaseNumber}
            onChangeText={setIngestCaseNumber}
            placeholder="e.g. CS(COMM) 412/2026"
          />
          <FocusedInput
            label="CNR Number (optional)"
            value={ingestCnr}
            onChangeText={setIngestCnr}
            placeholder="16-char CNR"
            autoCapitalize="characters"
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <FocusedInput
                label="Court No."
                value={ingestCourtNo}
                onChangeText={setIngestCourtNo}
                placeholder="Court 4"
              />
            </View>
            <View style={{ flex: 1 }}>
              <FocusedInput
                label="Item No."
                value={ingestItemNo}
                onChangeText={setIngestItemNo}
                placeholder="12"
              />
            </View>
          </View>
          <FocusedInput
            label="Judge Name (optional)"
            value={ingestJudge}
            onChangeText={setIngestJudge}
            placeholder="Hon'ble Justice..."
          />
          <ActionChip
            testID="official-cl-ingest-submit"
            label={busy ? "Ingesting..." : "Ingest Versioned Entry"}
            icon="cloud-upload-outline"
            variant="primary"
            disabled={busy}
            fullWidth
            onPress={handleIngest}
          />
        </View>
      ) : (
        <ResourceView resource={snapsRes.resource} reload={snapsRes.reload}>
          {(snapshots: OfficialCauseListSnapshot[]) =>
            snapshots.length === 0 ? (
              <Empty
                title="No official cause-list versions"
                message="Check the official court portal or ingest parsed entries to overlay item numbers."
              />
            ) : (
              <View style={{ gap: 10 }}>
                {snapshots.map((snap) => (
                  <SurfaceCard key={snap.id} testID={`official-cl-snap-${snap.id}`}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      <StatusMarker status="active" label={`v${snap.version_number}`} />
                      <StatusMarker status="info" label={formatEnumLabel(snap.list_type)} />
                      <StatusMarker
                        status={snap.matched_count > 0 ? "completed" : "closed"}
                        label={`${snap.matched_count} matched`}
                      />
                      {snap.needs_review_count > 0 ? (
                        <StatusMarker
                          status="warning"
                          label={`${snap.needs_review_count} review`}
                        />
                      ) : null}
                    </View>
                    <Text style={styles.heading}>{snap.court_name}</Text>
                    {snap.status_detail ? (
                      <Text style={styles.muted}>{snap.status_detail}</Text>
                    ) : null}
                    {snap.entries.map((entry) => (
                      <View
                        key={entry.id}
                        style={{
                          borderTopWidth: 1,
                          borderTopColor: colors.line,
                          paddingTop: 8,
                          gap: 4,
                        }}
                      >
                        <Text style={[styles.body, { fontFamily: fonts.sansSemiBold }]}>
                          {entry.case_number || entry.cnr_number || entry.case_title || "Entry"}
                        </Text>
                        <Text style={styles.muted}>
                          Court: {entry.court_number || "—"} · Item: {entry.item_number || "—"} ·{" "}
                          {formatEnumLabel(entry.match_status)}
                        </Text>
                        {entry.manual_override_fields.length > 0 ? (
                          <Text style={[styles.muted, { color: colors.brand }]}>
                            Overridden: {entry.manual_override_fields.join(", ")}
                          </Text>
                        ) : null}
                        {canWrite ? (
                          <ActionChip
                            testID={`official-cl-override-${entry.id}`}
                            label="Override Entry"
                            icon="create-outline"
                            variant="outline"
                            onPress={() => {
                              setOverrideEntry(entry);
                              setOvCourtNo(entry.court_number ?? "");
                              setOvItemNo(entry.item_number ?? "");
                              setOvJudge(entry.judge_name ?? "");
                            }}
                          />
                        ) : null}
                      </View>
                    ))}
                  </SurfaceCard>
                ))}
              </View>
            )
          }
        </ResourceView>
      )}

      {overrideEntry ? (
        <SurfaceCard accentColor={colors.brand} testID="official-cl-override-box">
          <Text style={styles.heading}>Override Entry (Originals Preserved)</Text>
          <FocusedInput label="Court No." value={ovCourtNo} onChangeText={setOvCourtNo} />
          <FocusedInput label="Item No." value={ovItemNo} onChangeText={setOvItemNo} />
          <FocusedInput label="Judge Name" value={ovJudge} onChangeText={setOvJudge} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <ActionChip
              testID="official-cl-override-save"
              label={busy ? "Saving..." : "Save Override"}
              variant="primary"
              disabled={busy}
              onPress={handleOverride}
            />
            <ActionChip
              label="Cancel"
              variant="outline"
              onPress={() => setOverrideEntry(null)}
            />
          </View>
        </SurfaceCard>
      ) : null}
    </SheetModal>
  );
}

// ---------------------------------------------------------------------------
// 8. Case Tracking Bulk Order Import ("Download All Files") Panel (IMP-001)
// ---------------------------------------------------------------------------

export function BulkOrderImportPanel({
  dec22,
  asyncJobs,
  parity,
  requestBytes,
  bookmarkId,
}: {
  dec22: Dec22ParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  parity?: WorkspaceParityRepository;
  requestBytes?: RequestBytes;
  bookmarkId: string;
}) {
  const toast = useToast();
  const [preview, setPreview] = useState<BulkOrderImportPreview | null>(null);
  const [job, setJob] = useState<BulkOrderImportJob | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [openingSourceId, setOpeningSourceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openOrderSource = async (item: {
    update_id: string;
    source_title: string;
    source_url: string | null;
  }) => {
    const raw = item.source_url?.trim();
    if (!raw) return;
    if (raw.startsWith("/api/")) {
      if (openingSourceId !== null) return;
      if (!requestBytes || !parity) {
        toast.show(
          "Order source download requires an active binary session transport.",
          "info",
        );
        return;
      }
      setOpeningSourceId(item.update_id);
      try {
        const fetched = await parity.downloadTrackedCaseOrderSource(
          bookmarkId,
          item.update_id,
          requestBytes,
          false,
        );
        try {
          if (!fetched.bytes.byteLength) {
            throw new Error("Order document was empty.");
          }
          const mimeType = fetched.contentType || "application/pdf";
          const ext = mimeType.toLowerCase().includes("pdf") ? "pdf" : "html";
          const safeName = `order-${item.update_id}.${ext}`;
          await openPrivateExportFile({
            bytes: fetched.bytes,
            filename: safeName,
            mimeType,
            title: item.source_title,
            message: item.source_title,
          });
          toast.show("Order source ready.", "success");
        } finally {
          fetched.bytes.fill(0);
        }
      } catch (err) {
        toast.show(mutationFailureMessage(err), "danger");
      } finally {
        setOpeningSourceId(null);
      }
      return;
    }
    await openVerifiedHttpsUrl(raw, toast);
  };

  const importAsyncJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume: asyncJobs
      ? { kind: "bulk_order_import", resourceId: bookmarkId }
      : undefined,
    onCompleted: (done) => {
      if (done.result) {
        const completedJob = done.result as unknown as BulkOrderImportJob;
        setJob(completedJob);
        toast.show(
          `Imported ${completedJob.imported_files ?? 0} order(s) into Matter Documents.`,
          (completedJob.failed_files ?? 0) > 0 ? "info" : "success",
        );
      } else {
        toast.show("Bulk order import completed.", "success");
      }
      void loadPreview(true);
    },
  });

  // Auto-poll if a direct bulk import job is still running, surviving transient blips
  useEffect(() => {
    if (!job || !["queued", "running"].includes(job.status)) return;
    const jobId = job.id;
    let alive = true;
    let consecutiveErrors = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ctrl = new AbortController();

    const pollOnce = async () => {
      if (!alive || ctrl.signal.aborted) return;
      try {
        const fresh = await dec22.getBulkOrderImportJob(
          bookmarkId,
          jobId,
          ctrl.signal,
        );
        if (!alive || ctrl.signal.aborted) return;
        consecutiveErrors = 0;
        setJob(fresh);
        if (!["queued", "running"].includes(fresh.status)) return;
      } catch (err) {
        if (!alive || ctrl.signal.aborted) return;
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          setError(
            mutationFailureMessage(
              err,
              "Unable to refresh bulk order import progress. Tap Refresh to check status.",
            ),
          );
          return;
        }
      }
      if (alive && !ctrl.signal.aborted) {
        timer = setTimeout(() => {
          void pollOnce();
        }, 3000);
      }
    };

    timer = setTimeout(() => {
      void pollOnce();
    }, 3000);
    return () => {
      alive = false;
      clearTimeout(timer ?? undefined);
      ctrl.abort();
    };
  }, [job?.id, job?.status, bookmarkId, dec22]);

  const busy = loading || importAsyncJob.submitting || importAsyncJob.isActive;

  const loadPreview = async (force = false) => {
    if (!force && busy) return;
    setLoading(true);
    setError(null);
    try {
      const p = await dec22.previewBulkOrderImport(bookmarkId);
      setPreview(p);
    } catch (err) {
      setError(mutationFailureMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const runImport = async () => {
    if (busy) return;
    setError(null);
    if (asyncJobs) {
      setConfirmOpen(false);
      await importAsyncJob.start((r) => r.enqueueBulkOrderImport(bookmarkId));
      return;
    }
    setLoading(true);
    try {
      const started = await dec22.startBulkOrderImport(bookmarkId);
      setJob(started);
      setConfirmOpen(false);
      toast.show(
        `Imported ${started.imported_files} order(s) into Matter Documents.`,
        started.failed_files > 0 ? "info" : "success",
      );
    } catch (err) {
      setError(mutationFailureMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const retryFailed = async () => {
    if (!job || busy) return;
    setError(null);
    if (asyncJobs) {
      await importAsyncJob.start((r) =>
        r.enqueueBulkOrderImport(bookmarkId, undefined, job.id),
      );
      return;
    }
    setLoading(true);
    try {
      const retried = await dec22.retryFailedBulkOrderImport(bookmarkId, job.id);
      setJob(retried);
      toast.show("Retried failed order imports.", "success");
    } catch (err) {
      setError(mutationFailureMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SurfaceCard testID="bulk-order-import-panel">
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.heading}>Bulk Order & Judgment Import</Text>
          <Text style={styles.muted}>
            Import court orders directly into linked Matter Documents with SHA-256 deduplication.
          </Text>
        </View>
        <ActionChip
          testID="bulk-order-preview-btn"
          label={busy ? "Checking..." : preview ? "Refresh" : "Preview Orders"}
          icon="cloud-download-outline"
          variant="secondary"
          disabled={busy}
          onPress={() => void loadPreview(false)}
        />
      </View>

      <AsyncJobBanner
        testID="bulk-order-async-job-banner"
        subjectLabel="Bulk order import"
        job={importAsyncJob.job}
        submitting={importAsyncJob.submitting}
        cancelling={importAsyncJob.cancelling}
        elapsedSeconds={importAsyncJob.elapsedSeconds}
        error={importAsyncJob.error}
        pollWarning={importAsyncJob.pollWarning}
        onCancel={() => void importAsyncJob.cancel()}
        onRefreshStatus={() => void importAsyncJob.refresh()}
        onRefreshSaved={() => {
          importAsyncJob.reset();
          void loadPreview(true);
        }}
        onRetry={() => void runImport()}
        onDismiss={importAsyncJob.reset}
      />

      {error ? <InlineBanner tone="danger" message={error} /> : null}

      {preview ? (
        <View style={{ gap: 8 }}>
          <CounterStrip
            items={[
              { key: "available", label: "Available", value: preview.available_count, tone: "info" },
              { key: "imported", label: "Imported", value: preview.already_imported_count, tone: "success" },
            ]}
          />
          {!preview.can_upload_documents && preview.permission_reason ? (
            <InlineBanner tone="warning" message={preview.permission_reason} />
          ) : null}
          {preview.items.map((item) => {
            const hasSafeSource = Boolean(
              item.source_url &&
                (item.source_url.startsWith("/api/") ||
                  safeHttpsUrl(item.source_url)),
            );
            return (
              <View
                key={item.update_id}
                style={{
                  borderTopWidth: 1,
                  borderTopColor: colors.line,
                  paddingTop: 6,
                  gap: 4,
                }}
              >
                <Text style={styles.body}>{item.source_title}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <StatusMarker
                    status={item.already_imported ? "closed" : "active"}
                    label={item.already_imported ? "Already imported" : "Ready"}
                  />
                  {item.source_order_date ? (
                    <StatusMarker status="closed" label={formatShortDate(item.source_order_date)} />
                  ) : null}
                  {item.date_review_required ? (
                    <StatusMarker status="warning" label="Date needs review" />
                  ) : null}
                </View>
                {hasSafeSource ? (
                  <View style={styles.row}>
                    <ActionChip
                      testID={`bulk-order-source-${item.update_id}`}
                      label={
                        openingSourceId === item.update_id
                          ? "Opening..."
                          : "Open order source"
                      }
                      icon="open-outline"
                      variant="outline"
                      disabled={openingSourceId !== null}
                      onPress={() => void openOrderSource(item)}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
          {preview.can_upload_documents && preview.available_count > 0 ? (
            <ActionChip
              testID="bulk-order-start-btn"
              label={`Import All Orders (${preview.available_count})`}
              icon="cloud-download-outline"
              variant="primary"
              disabled={busy}
              fullWidth
              onPress={() => {
                setError(null);
                setConfirmOpen(true);
              }}
            />
          ) : null}
        </View>
      ) : null}

      {job ? (
        <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }}>
          <Text style={styles.heading}>Import Summary ({formatEnumLabel(job.status)})</Text>
          <CounterStrip
            items={[
              { key: "imported", label: "Imported", value: job.imported_files, tone: "success" },
              { key: "duplicates", label: "Duplicates", value: job.duplicate_files },
              {
                key: "failed",
                label: "Failed",
                value: job.failed_files,
                tone: job.failed_files > 0 ? "danger" : "success",
              },
            ]}
          />
          {job.items.map((it) => (
            <View key={it.id} style={{ gap: 2 }}>
              <Text style={styles.body}>
                {it.source_title} — {formatEnumLabel(it.status)}
              </Text>
              {it.error_message ? (
                <Text style={[styles.muted, { color: colors.danger }]}>{it.error_message}</Text>
              ) : null}
            </View>
          ))}
          {job.failed_files > 0 ? (
            <ActionChip
              testID="bulk-order-retry-btn"
              label={busy ? "Retrying..." : "Retry Failed Imports"}
              icon="refresh-outline"
              variant="danger"
              disabled={busy}
              onPress={retryFailed}
            />
          ) : null}
        </View>
      ) : null}

      <ConfirmSheet
        visible={confirmOpen}
        title="Import orders into Matter Documents?"
        message={`Import ${preview?.available_count ?? 0} order/judgment file(s) directly into ${preview?.matter_code || "the linked matter"}'s Documents? Existing files are skipped automatically.`}
        confirmLabel="Import Orders"
        busy={busy}
        error={error}
        onConfirm={runImport}
        onCancel={() => {
          if (!busy) setConfirmOpen(false);
        }}
        testID="bulk-order-confirm-sheet"
      />
    </SurfaceCard>
  );
}

// ---------------------------------------------------------------------------
// 9. Outside Counsel Combined Directory Search & Import Sheet (P2-002)
// ---------------------------------------------------------------------------

export function OutsideCounselDirectorySheet({
  visible,
  dec22,
  contractsIp,
  parity,
  matterId,
  canManage,
  onClose,
  onImported,
}: {
  visible: boolean;
  dec22: Dec22ParityRepository;
  contractsIp?: ContractsIpOpsRepository;
  parity?: WorkspaceParityRepository;
  matterId?: string | null;
  canManage: boolean;
  onClose: () => void;
  onImported?: () => void;
}) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [city, setCity] = useState("");
  const [practiceArea, setPracticeArea] = useState("");
  const [court, setCourt] = useState("");
  const [roleSummary, setRoleSummary] = useState("Outside Counsel");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Awaited<
    ReturnType<Dec22ParityRepository["searchOutsideCounselDirectory"]>
  > | null>(null);

  // Add / Edit workspace counsel form state
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [pendingAssignCounselId, setPendingAssignCounselId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formContact, setFormContact] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formCity, setFormCity] = useState("");
  const [formPracticeAreas, setFormPracticeAreas] = useState("");
  const [formJurisdictions, setFormJurisdictions] = useState("");
  const [formAssignToMatter, setFormAssignToMatter] = useState(Boolean(matterId));
  const [formErr, setFormErr] = useState<string | null>(null);

  // Inline deactivation confirmation inside the sheet modal (no nested <Modal>)
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);

  // Assign workspace counsel to a picked matter (when no matterId prop was supplied)
  const [assignTargetCounsel, setAssignTargetCounsel] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [assignMatterId, setAssignMatterId] = useState<string | null>(null);
  const [assignMatterLabel, setAssignMatterLabel] = useState<string | null>(null);
  const [assignMatterPickerOpen, setAssignMatterPickerOpen] = useState(false);
  const [assignRoleInput, setAssignRoleInput] = useState("Outside Counsel");

  const fetchDirectory = async (overrides?: { q?: string }) => {
    const queryText = overrides?.q !== undefined ? overrides.q : q;
    const data = await dec22.searchOutsideCounselDirectory({
      q: queryText.trim() || undefined,
      city: city.trim() || undefined,
      practice_area: practiceArea.trim() || undefined,
      court: court.trim() || undefined,
    });
    setRes(data);
  };

  const runSearch = async (overrides?: { q?: string }) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fetchDirectory(overrides);
    } catch (err) {
      setError(mutationFailureMessage(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (visible && !res) {
      void runSearch();
    }
    if (!visible) {
      setConfirmDeactivateId(null);
      setAssignMatterPickerOpen(false);
    }
  }, [visible]);

  const splitTags = (raw: string): string[] =>
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const openAddWorkspaceForm = () => {
    setEditId(null);
    setPendingAssignCounselId(null);
    setFormName("");
    setFormContact("");
    setFormEmail("");
    setFormPhone("");
    setFormCity("");
    setFormPracticeAreas("");
    setFormJurisdictions("");
    setFormAssignToMatter(Boolean(matterId));
    setFormErr(null);
    setAddFormOpen(true);
  };

  const openEditWorkspaceForm = (w: {
    id: string;
    name: string;
    primary_contact_name: string | null;
    email: string | null;
    phone: string | null;
    city: string | null;
    practice_areas: string[];
    courts: string[];
  }) => {
    setEditId(w.id);
    setPendingAssignCounselId(null);
    setFormName(w.name);
    setFormContact(w.primary_contact_name ?? "");
    setFormEmail(w.email ?? "");
    setFormPhone(w.phone ?? "");
    setFormCity(w.city ?? "");
    setFormPracticeAreas(w.practice_areas.join(", "));
    setFormJurisdictions(w.courts.join(", "));
    setFormErr(null);
    setAddFormOpen(true);
  };

  const handleSaveWorkspaceCounsel = async () => {
    if (!contractsIp || busy) return;
    if (formName.trim().length < 2) {
      setFormErr("Enter a firm or advocate name (at least 2 characters).");
      return;
    }
    setBusy(true);
    setFormErr(null);
    setError(null);
    try {
      const payload = {
        name: formName.trim(),
        primary_contact_name: formContact.trim() || null,
        primary_contact_email: formEmail.trim() || null,
        primary_contact_phone: formPhone.trim() || null,
        firm_city: formCity.trim() || null,
        practice_areas: splitTags(formPracticeAreas),
        jurisdictions: splitTags(formJurisdictions),
      };
      if (editId) {
        await contractsIp.updateOutsideCounsel(editId, payload);
        if (matterId && pendingAssignCounselId === editId && formAssignToMatter) {
          await contractsIp.assignOutsideCounsel({
            matter_id: matterId,
            counsel_id: editId,
            role_summary: roleSummary.trim() || "Outside Counsel",
          });
          setPendingAssignCounselId(null);
          toast.show(`${payload.name} updated & assigned to matter.`, "success");
        } else {
          toast.show("Outside counsel updated.", "success");
        }
      } else {
        const created = await contractsIp.createOutsideCounsel({
          ...payload,
          panel_status: "active",
        });
        if (matterId && formAssignToMatter) {
          try {
            await contractsIp.assignOutsideCounsel({
              matter_id: matterId,
              counsel_id: created.id,
              role_summary: roleSummary.trim() || "Outside Counsel",
            });
            toast.show(`${created.name} added & assigned to matter.`, "success");
          } catch (assignErr) {
            // Switch to edit/assign mode with created.id and reload list so retry never duplicates the profile.
            setEditId(created.id);
            setPendingAssignCounselId(created.id);
            onImported?.();
            try {
              await fetchDirectory();
            } catch {
              // Keep the assignment error surfaced even if the refresh fails.
            }
            setFormErr(
              `${created.name} was added to your panel, but matter assignment failed: ${mutationFailureMessage(assignErr)}`,
            );
            return;
          }
        } else {
          toast.show(`${created.name} added to workspace panel.`, "success");
        }
      }
      setAddFormOpen(false);
      setEditId(null);
      setPendingAssignCounselId(null);
      onImported?.();
      await fetchDirectory();
    } catch (err) {
      setFormErr(mutationFailureMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCounselStatus = async (w: {
    id: string;
    name: string;
    status: string;
  }) => {
    if (!contractsIp || busy) return;
    const nextStatus = w.status === "inactive" ? "active" : "inactive";
    setBusy(true);
    setError(null);
    try {
      await contractsIp.updateOutsideCounsel(w.id, {
        panel_status: nextStatus,
      });
      setConfirmDeactivateId(null);
      toast.show(
        nextStatus === "active"
          ? `${w.name} activated.`
          : `${w.name} deactivated.`,
        "success",
      );
      onImported?.();
      await fetchDirectory();
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusy(false);
    }
  };

  const handleAssignWorkspaceCounsel = async (
    counselId: string,
    counselName: string,
    targetMatterId: string,
    role: string,
  ) => {
    if (!contractsIp || busy) return;
    setBusy(true);
    setError(null);
    try {
      await contractsIp.assignOutsideCounsel({
        matter_id: targetMatterId,
        counsel_id: counselId,
        role_summary: role.trim() || "Outside Counsel",
      });
      setAssignTargetCounsel(null);
      setAssignMatterId(null);
      setAssignMatterLabel(null);
      setAssignMatterPickerOpen(false);
      toast.show(`${counselName} assigned to matter.`, "success");
      onImported?.();
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (item: {
    name: string;
    firm_name: string;
    city: string;
    state: string;
    courts: string[];
    practice_areas: string[];
    contact_email: string | null;
    contact_phone: string | null;
    source_name: string;
    source_url: string;
  }) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const imported = await dec22.importAndAssignOutsideCounsel({
        name: item.name,
        firm_name: item.firm_name,
        city: item.city,
        state: item.state,
        courts: item.courts,
        practice_areas: item.practice_areas,
        email: sanitizeDirectoryEmail(item.contact_email),
        phone: item.contact_phone,
        source_name: item.source_name,
        source_url: item.source_url,
        matter_id: matterId ?? null,
        role_summary: roleSummary.trim() || "Outside Counsel",
      });
      toast.show(
        imported.assigned_to_matter
          ? `${imported.name} added & assigned to matter.`
          : `${imported.name} added to panel.`,
        "success",
      );
      onImported?.();
      await fetchDirectory();
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal
      visible={visible}
      title="Search Outside Counsel & Indian Directory"
      subtitle="Manage your workspace panel and search curated Indian advocates and law firms."
      closeDisabled={busy}
      onClose={() => {
        if (!busy) onClose();
      }}
      testID="outside-counsel-directory-sheet"
    >
      <SearchBar
        testID="oc-dir-search-input"
        value={q}
        onChangeText={setQ}
        onSubmit={() => void runSearch()}
        onClear={() => {
          setQ("");
          void runSearch({ q: "" });
        }}
        placeholder="Advocate name, law firm, or specialty..."
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <FocusedInput label="City" value={city} onChangeText={setCity} placeholder="Mumbai, Delhi" />
        </View>
        <View style={{ flex: 1 }}>
          <FocusedInput
            label="Practice Area"
            value={practiceArea}
            onChangeText={setPracticeArea}
            placeholder="IP, Arbitration"
          />
        </View>
      </View>
      <FocusedInput label="Court" value={court} onChangeText={setCourt} placeholder="Bombay High Court" />
      {matterId ? (
        <FocusedInput
          label="Assignment Role"
          value={roleSummary}
          onChangeText={setRoleSummary}
          placeholder="Arguing Counsel / Local Counsel"
        />
      ) : null}
      <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
        <ActionChip
          testID="oc-dir-run-search"
          label={busy ? "Searching..." : "Search Counsel"}
          icon="search-outline"
          variant="primary"
          disabled={busy}
          onPress={() => void runSearch()}
        />
        {canManage && contractsIp ? (
          <ActionChip
            testID="oc-dir-add-workspace-btn"
            label="Add counsel to workspace"
            icon="person-add-outline"
            variant="secondary"
            disabled={busy}
            onPress={openAddWorkspaceForm}
          />
        ) : null}
      </View>

      {addFormOpen && canManage && contractsIp ? (
        <SurfaceCard
          testID="oc-dir-workspace-form"
          accentColor={colors.brand}
        >
          <Text style={styles.heading}>
            {editId ? "Edit workspace counsel" : "Add counsel to workspace"}
          </Text>
          <FocusedInput
            testID="oc-ws-form-name"
            label="Advocate or firm name *"
            value={formName}
            onChangeText={setFormName}
            placeholder="Full name or law firm"
          />
          <FocusedInput
            testID="oc-ws-form-contact"
            label="Primary contact"
            value={formContact}
            onChangeText={setFormContact}
            placeholder="Contact person name"
          />
          <FocusedInput
            testID="oc-ws-form-email"
            label="Email"
            value={formEmail}
            onChangeText={setFormEmail}
            placeholder="advocate@chambers.in"
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <FocusedInput
            testID="oc-ws-form-phone"
            label="Phone"
            value={formPhone}
            onChangeText={setFormPhone}
            placeholder="+91 ..."
            keyboardType="phone-pad"
          />
          <FocusedInput
            testID="oc-ws-form-city"
            label="City"
            value={formCity}
            onChangeText={setFormCity}
            placeholder="New Delhi / Mumbai"
          />
          <FocusedInput
            label="Practice areas (comma-separated)"
            value={formPracticeAreas}
            onChangeText={setFormPracticeAreas}
            placeholder="Arbitration, Commercial Litigation"
          />
          <FocusedInput
            label="Courts / Jurisdictions (comma-separated)"
            value={formJurisdictions}
            onChangeText={setFormJurisdictions}
            placeholder="Delhi High Court, Supreme Court"
          />
          {(!editId || pendingAssignCounselId === editId) && matterId ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                paddingVertical: 4,
              }}
            >
              <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                Assign to this matter immediately
              </Text>
              <Switch
                testID="oc-ws-form-assign-switch"
                value={formAssignToMatter}
                onValueChange={setFormAssignToMatter}
                accessibilityLabel="Assign newly added counsel to this matter"
                accessibilityState={{ checked: formAssignToMatter }}
              />
            </View>
          ) : null}
          {formErr ? <InlineBanner tone="danger" message={formErr} /> : null}
          <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
            <ActionChip
              testID="oc-ws-form-save"
              label={
                busy
                  ? "Saving..."
                  : pendingAssignCounselId && editId === pendingAssignCounselId
                    ? "Retry assignment"
                    : editId
                      ? "Save changes"
                      : "Save counsel"
              }
              icon="checkmark-outline"
              variant="primary"
              disabled={busy}
              onPress={() => void handleSaveWorkspaceCounsel()}
            />
            <ActionChip
              label="Cancel"
              variant="outline"
              disabled={busy}
              onPress={() => {
                setAddFormOpen(false);
                setEditId(null);
                setPendingAssignCounselId(null);
              }}
            />
          </View>
        </SurfaceCard>
      ) : null}

      {assignTargetCounsel && canManage && contractsIp && parity ? (
        <SurfaceCard
          testID="oc-dir-assign-matter-box"
          accentColor={colors.info}
        >
          {assignMatterPickerOpen ? (
            <InlineRecordPicker
              testID="oc-dir-assign-matter-picker"
              visible={assignMatterPickerOpen}
              title="Select matter"
              subtitle="Search matters to assign outside counsel."
              searchPlaceholder="Search by code or title..."
              selectedId={assignMatterId}
              selectedLabel={assignMatterLabel}
              loadPage={async (query, cursor, signal) => {
                const page = await parity.listMattersLite(query, cursor, signal);
                return {
                  items: page.matters.map((m) => ({
                    id: m.id,
                    title: `${m.matter_code} · ${m.title}`,
                    subtitle: m.client_name || undefined,
                    badgeStatus: m.status,
                  })),
                  nextCursor: page.next_cursor,
                };
              }}
              onSelect={(opt) => {
                setAssignMatterId(opt.id);
                setAssignMatterLabel(opt.title);
              }}
              onBack={() => setAssignMatterPickerOpen(false)}
              onClose={() => setAssignMatterPickerOpen(false)}
            />
          ) : (
            <>
              <Text style={styles.heading}>
                Assign {assignTargetCounsel.name} to a matter
              </Text>
              <RecordPickerField
                testID="oc-dir-assign-matter-trigger"
                clearTestID="oc-dir-assign-matter-clear"
                label="Matter *"
                valueLabel={assignMatterLabel}
                placeholder="Pick a matter..."
                onPress={() => setAssignMatterPickerOpen(true)}
                onClear={() => {
                  setAssignMatterId(null);
                  setAssignMatterLabel(null);
                }}
              />
              <FocusedInput
                label="Role summary"
                value={assignRoleInput}
                onChangeText={setAssignRoleInput}
                placeholder="Arguing Counsel / Local Counsel"
              />
              <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                <ActionChip
                  testID="oc-dir-assign-matter-confirm"
                  label={busy ? "Assigning..." : "Confirm assignment"}
                  icon="checkmark-outline"
                  variant="primary"
                  disabled={busy || !assignMatterId}
                  onPress={() => {
                    if (assignMatterId) {
                      void handleAssignWorkspaceCounsel(
                        assignTargetCounsel.id,
                        assignTargetCounsel.name,
                        assignMatterId,
                        assignRoleInput,
                      );
                    }
                  }}
                />
                <ActionChip
                  label="Cancel"
                  variant="outline"
                  disabled={busy}
                  onPress={() => {
                    setAssignTargetCounsel(null);
                    setAssignMatterPickerOpen(false);
                  }}
                />
              </View>
            </>
          )}
        </SurfaceCard>
      ) : null}

      {error ? (
        <InlineBanner testID="oc-dir-error-banner" tone="danger" message={error} />
      ) : null}

      {res ? (
        <View style={{ gap: 10 }}>
          {res.external_source_note ? (
            <InlineBanner
              tone="info"
              message={res.external_source_note}
              actionLabel={res.external_directory_url ? "Open LawRato Directory" : undefined}
              onAction={
                res.external_directory_url
                  ? () => openVerifiedHttpsUrl(res.external_directory_url, toast)
                  : undefined
              }
            />
          ) : null}

          <SectionRule title={`Workspace Panel (${res.workspace_results.length})`} />
          {res.workspace_results.length === 0 ? (
            <Text style={styles.muted}>No matching advocates on your current panel.</Text>
          ) : (
            res.workspace_results.map((w) => {
              const isInactive = w.status === "inactive";
              const isConfirmingDeactivate = confirmDeactivateId === w.id;
              return (
                <SurfaceCard key={w.id} testID={`oc-dir-workspace-${w.id}`}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <Text
                      style={[
                        styles.heading,
                        { flex: 1, minWidth: 0 },
                      ]}
                    >
                      {w.name}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker
                        status={w.status}
                        label={isInactive ? "Archived on panel" : undefined}
                      />
                    </View>
                  </View>
                  <Text style={styles.muted}>
                    {[w.firm_name, w.city, w.courts.join(", ")].filter(Boolean).join(" · ")}
                  </Text>
                  {w.email || w.phone ? (
                    <Text style={styles.label}>
                      {[w.email, w.phone].filter(Boolean).join(" · ")}
                    </Text>
                  ) : null}
                  {canManage && contractsIp ? (
                    isConfirmingDeactivate ? (
                      <View
                        testID={`oc-dir-ws-deactivate-confirm-box-${w.id}`}
                        style={{
                          borderTopWidth: 1,
                          borderTopColor: colors.line,
                          paddingTop: 8,
                          gap: 8,
                        }}
                      >
                        <Text style={styles.muted}>
                          Deactivate {w.name}? Existing matter assignments are kept, but they will be hidden from new assignments.
                        </Text>
                        <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                          <ActionChip
                            testID={`oc-dir-ws-deactivate-cancel-${w.id}`}
                            label="Cancel"
                            variant="outline"
                            disabled={busy}
                            onPress={() => setConfirmDeactivateId(null)}
                          />
                          <ActionChip
                            testID={`oc-dir-ws-deactivate-confirm-${w.id}`}
                            label={busy ? "Deactivating..." : "Confirm Deactivate"}
                            icon="close-circle-outline"
                            variant="dangerSolid"
                            disabled={busy}
                            onPress={() => void handleToggleCounselStatus(w)}
                          />
                        </View>
                      </View>
                    ) : (
                      <View style={[styles.row, { flexWrap: "wrap", gap: 8, paddingTop: 4 }]}>
                        {!isInactive && (matterId || parity) ? (
                          <ActionChip
                            testID={`oc-dir-ws-assign-${w.id}`}
                            label="Assign to matter"
                            icon="person-add-outline"
                            variant="primary"
                            disabled={busy}
                            onPress={() => {
                              if (matterId) {
                                void handleAssignWorkspaceCounsel(
                                  w.id,
                                  w.name,
                                  matterId,
                                  roleSummary,
                                );
                              } else {
                                setAssignTargetCounsel({ id: w.id, name: w.name });
                                setAssignMatterId(null);
                                setAssignMatterLabel(null);
                                setAssignMatterPickerOpen(false);
                                setAssignRoleInput("Outside Counsel");
                              }
                            }}
                          />
                        ) : null}
                        <ActionChip
                          testID={`oc-dir-ws-edit-${w.id}`}
                          label="Edit"
                          icon="create-outline"
                          variant="outline"
                          disabled={busy}
                          onPress={() => openEditWorkspaceForm(w)}
                        />
                        <ActionChip
                          testID={`oc-dir-ws-toggle-${w.id}`}
                          label={isInactive ? "Activate" : "Deactivate"}
                          icon={isInactive ? "checkmark-circle-outline" : "close-circle-outline"}
                          variant={isInactive ? "secondary" : "danger"}
                          disabled={busy}
                          onPress={() => {
                            if (isInactive) {
                              void handleToggleCounselStatus(w);
                            } else {
                              setError(null);
                              setConfirmDeactivateId(w.id);
                            }
                          }}
                        />
                      </View>
                    )
                  ) : null}
                </SurfaceCard>
              );
            })
          )}

          <SectionRule title={`Indian Legal Directory (${res.external_suggestions.length})`} />
          {res.external_suggestions.length === 0 ? (
            <Text style={styles.muted}>No external directory suggestions matched.</Text>
          ) : (
            res.external_suggestions.map((ext) => {
              const verifiedEmail = sanitizeDirectoryEmail(ext.contact_email);
              return (
              <SurfaceCard key={ext.directory_id} testID={`oc-dir-ext-${ext.directory_id}`}>
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                  <StatusMarker status="info" label={ext.city || "India"} />
                  {ext.already_in_workspace ? (
                    <StatusMarker status="completed" label="On Panel" />
                  ) : null}
                </View>
                <Text style={styles.heading}>{ext.name}</Text>
                <Text style={styles.muted}>
                  {[ext.firm_name, ext.courts.join(", ")].filter(Boolean).join(" · ")}
                </Text>
                <Text testID={`oc-dir-ext-email-${ext.directory_id}`} style={styles.muted}>
                  {verifiedEmail ?? "Email not available"}
                </Text>
                {ext.experience_summary ? (
                  <Text style={styles.body}>{ext.experience_summary}</Text>
                ) : null}
                <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
                  {canManage ? (
                    <ActionChip
                      testID={`oc-dir-import-${ext.directory_id}`}
                      label={matterId ? "Add & Assign" : "Add to Panel"}
                      icon="person-add-outline"
                      variant="primary"
                      disabled={busy}
                      onPress={() => handleImport(ext)}
                    />
                  ) : null}
                  {ext.source_url ? (
                    <ActionChip
                      label="Profile Source"
                      icon="open-outline"
                      variant="ghost"
                      onPress={() => openVerifiedHttpsUrl(ext.source_url, toast)}
                    />
                  ) : null}
                </View>
              </SurfaceCard>
              );
            })
          )}
        </View>
      ) : null}
    </SheetModal>
  );
}
