import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { Platform, RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton, NativeSegments } from "../../components/NativeControls";
import { Empty, ResourceView } from "../../components/Content";
import {
  InlineBanner,
  RegisterHeader,
  StatusMarker,
  SurfaceCard,
  formatShortDateTime,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import {
  advanceInboxPage,
  createInboxAction,
  createInboxRepository,
  createInboxViewLease,
} from "../../domain/recipient-inbox";
import type {
  InboxPage,
  InboxRecord,
  InboxState,
  InboxTarget,
  InboxView,
  InboxRepository,
  InboxViewLease,
  InboxFrame,
} from "../../domain/recipient-inbox";
import type { AuthorizedRequest } from "../../domain/repository";
import { useResource } from "../useResource";
import type { LeaveGuard } from "../types";

function isBillingCheckoutAlert(record: InboxRecord): boolean {
  const path = (record.actionPath ?? "").toLowerCase();
  const eventType = (record.eventType ?? "").toLowerCase();
  return (
    path.startsWith("/app/admin/billing") ||
    path.startsWith("/app/billing") ||
    eventType.startsWith("billing") ||
    eventType.startsWith("subscription") ||
    eventType.includes("wallet")
  );
}

export function InboxScreen({
  request,
  openTarget,
  guard,
  onInboxChanged,
}: {
  request: AuthorizedRequest;
  openTarget: (target: InboxTarget, record?: InboxRecord) => void;
  guard: RefObject<LeaveGuard | null>;
  onInboxChanged?: () => void;
}) {
  const repository = useMemo(() => createInboxRepository(request), [request]);
  const [view, setView] = useState<InboxView>("active");
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const [message, setMessage] = useState<string | null>(null);
  const lease = useMemo(() => createInboxViewLease(), []);
  const after = history[history.length - 1];
  const { resource, reload } = useResource(
    `${view}:${after ?? "first"}`,
    (signal) => repository.page(view, after, signal),
  );
  const frame = lease.bind(
    `${view}:${after ?? "first"}`,
    resource.state === "ready" ? resource.data : null,
  );
  useEffect(() => {
    const owned: LeaveGuard = (leave) => {
      if (lease.leave()) leave();
      else if (lease.busy())
        setMessage(
          "Wait for the notification change to finish before leaving.",
        );
    };
    guard.current = owned;
    return () => {
      lease.dispose();
      if (guard.current === owned) guard.current = null;
    };
  }, [guard, lease]);
  const navigate = (action: () => void) => {
    lease.navigate(frame, () => {
      setMessage(null);
      action();
    });
  };
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={resource.state === "loading"}
          onRefresh={() =>
            navigate(() => {
              setHistory([null]);
              reload();
            })
          }
          tintColor={colors.brand}
          colors={[colors.brand]}
        />
      }
    >
      <RegisterHeader
        eyebrow="ALERTS & REMINDERS"
        title="Notifications"
        subtitle="Action-linked alerts and reminders you can currently open."
        testID="screen-inbox"
      />
      <NativeSegments
        label="Notification view"
        value={view}
        onChange={(value) => {
          if (value === view) return;
          navigate(() => {
            setView(value as InboxView);
            setHistory([null]);
          });
        }}
        options={[
          { value: "active", label: "Active" },
          { value: "dismissed", label: "Dismissed" },
        ]}
      />
      {message ? <InlineBanner tone="info" message={message} /> : null}
      <ResourceView resource={resource} reload={() => navigate(reload)}>
        {(page) => (
          <InboxPageContent
            key={`${view}:${after ?? "first"}`}
            page={page}
            repository={repository}
            lease={lease}
            frame={frame}
            openTarget={(target, record) => {
              navigate(() => {
                if (record && record.status === "unread") {
                  void repository
                    .change(record, "read")
                    .then(() => {
                      onInboxChanged?.();
                    })
                    .catch(() => undefined);
                }
                openTarget(target, record);
              });
            }}
            reload={reload}
            report={setMessage}
            onInboxChanged={onInboxChanged}
          />
        )}
      </ResourceView>
      {resource.state === "ready" ? (
        <View style={{ gap: 10 }}>
          <View style={styles.row}>
            {history.length > 1 ? (
              <View style={{ flex: 1 }}>
                <NativeButton
                  label="Newer notification page"
                  secondary
                  onPress={() =>
                    navigate(() => setHistory((current) => current.slice(0, -1)))
                  }
                />
              </View>
            ) : null}
            {resource.data.nextCursor ? (
              <View style={{ flex: 1 }}>
                <NativeButton
                  label="Older notification page"
                  secondary
                  disabled={history.length >= 100}
                  onPress={() => {
                    let next: (string | null)[];
                    try {
                      next = advanceInboxPage(history, resource.data.nextCursor!);
                    } catch {
                      setMessage("Return to the first page to continue.");
                      return;
                    }
                    navigate(() => setHistory(next));
                  }}
                />
              </View>
            ) : null}
          </View>
          {resource.data.nextCursor && history.length >= 100 ? (
            <Text style={styles.muted}>
              Return to the first page to continue.
            </Text>
          ) : null}
          <NativeButton
            label="Reload notifications"
            secondary
            onPress={() =>
              navigate(() => {
                setHistory([null]);
                reload();
              })
            }
          />
        </View>
      ) : null}
      <View style={styles.surfaceInset}>
        <Text style={styles.label}>
          Notifications are reminders. Open the current source record to confirm
          its dates and status. Push notifications are not enabled in this build.
        </Text>
      </View>
    </ScrollView>
  );
}

function InboxPageContent({
  page,
  repository,
  lease,
  frame,
  openTarget,
  reload,
  report,
  onInboxChanged,
}: {
  page: InboxPage;
  repository: InboxRepository;
  lease: InboxViewLease;
  frame: InboxFrame;
  openTarget: (target: InboxTarget, record?: InboxRecord) => void;
  reload: () => void;
  report: (message: string) => void;
  onInboxChanged?: () => void;
}) {
  const action = useMemo(
    () => createInboxAction(repository, { lease, frame }),
    [repository, page, lease, frame],
  );
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      action.dispose();
    };
  }, [action]);
  const change = async (
    record: InboxPage["items"][number],
    next: InboxState,
  ) => {
    if (!active.current || lease.busy() || action.blocked()) return;
    setBusy(true);
    try {
      const result = await action.change(record, next);
      if (!active.current) return;
      if (result.state === "confirmed") {
        report("Notification status saved. Loading its current state.");
        onInboxChanged?.();
        reload();
      } else if (result.state === "unverified") {
        setBlocked(true);
        report(
          "The status change could not be confirmed. Reload notifications before making another change.",
        );
      }
    } finally {
      if (active.current) setBusy(false);
    }
  };
  const visibleItems =
    Platform.OS === "ios"
      ? page.items.filter((record) => !isBillingCheckoutAlert(record))
      : page.items;
  return (
    <>
      {!visibleItems.length ? (
        <Empty
          icon="notifications-outline"
          title={
            page.historyExhausted
              ? "No current alerts on this page"
              : "No current alerts among these records"
          }
          message={
            page.historyExhausted
              ? "You have reached the end of this notification history."
              : "Older records are available on the next page."
          }
        />
      ) : null}
      {visibleItems.map((record) => {
        const unread = record.status === "unread";
        return (
          <SurfaceCard
            key={record.id}
            testID={`notification-${record.id}`}
            accentColor={unread ? colors.brand : undefined}
          >
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <Text
                accessibilityRole="header"
                style={[styles.heading, { flex: 1 }]}
              >
                {record.title}
              </Text>
              <StatusMarker status={record.status} />
            </View>
            <Text style={styles.fieldLabel}>
              {record.targetLabel || "Source title not recorded"}
            </Text>
            {record.body ? <Text style={styles.body}>{record.body}</Text> : null}
            <Text style={styles.mono}>
              {formatShortDateTime(record.createdAt)}
            </Text>
            <View style={{ gap: 8, marginTop: 4 }}>
              <NativeButton
                testID={`notification-${record.id}-open-source`}
                label="Open source record"
                secondary
                disabled={busy}
                onPress={() => openTarget(record.target, record)}
              />
              <View style={styles.row}>
                {record.status !== "read" ? (
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      testID={`notification-${record.id}-mark-read`}
                      label="Mark as read"
                      secondary
                      disabled={busy || blocked}
                      onPress={() => void change(record, "read")}
                    />
                  </View>
                ) : null}
                {record.status !== "dismissed" ? (
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      testID={`notification-${record.id}-dismiss`}
                      label="Dismiss notification"
                      secondary
                      disabled={busy || blocked}
                      onPress={() => void change(record, "dismissed")}
                    />
                  </View>
                ) : (
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      testID={`notification-${record.id}-restore`}
                      label="Restore notification"
                      secondary
                      disabled={busy || blocked}
                      onPress={() => void change(record, "unread")}
                    />
                  </View>
                )}
              </View>
            </View>
          </SurfaceCard>
        );
      })}
    </>
  );
}
