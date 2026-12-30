import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, ScrollView, Text, View } from "react-native";
import {
  NativeButton,
  NativeProgress,
  NativeSegments,
} from "../../components/NativeControls";
import {
  RecordPickerSheet,
  formatEnumLabel,
} from "../../components/BoundRegister";
import { Empty, Fact, RecordRow, ResourceView } from "../../components/Content";
import { colors, styles } from "../../components/theme";
import { displayDay } from "../../domain/contracts";
import type { MatterRef, Today, WorkItem } from "../../domain/contracts";
import {
  createMatterWorkQueueController,
  createMatterWorkQueueRepository,
} from "../../domain/matter-work-queue";
import type {
  MatterWorkQueueController,
  QueueOwnership,
} from "../../domain/matter-work-queue";
import type { AuthorizedRequest } from "../../domain/repository";
import type { Resource } from "../useResource";
import { WorkRow } from "./WorkRow";

function workErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "detail" in err && typeof (err as { detail?: unknown }).detail === "string") {
    return (err as { detail: string }).detail;
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  return "Could not update task assignment. Try again.";
}

type QueueEntry = {
  request: AuthorizedRequest;
  subjectKey: string;
  controller: MatterWorkQueueController;
};
export function WorkScreen({
  resource,
  reload,
  openWork,
  openMatter,
  request,
  memberId,
  subjectKey,
  active,
  available,
  deactivate,
  backHandler,
  capabilities,
}: {
  resource: Resource<Today>;
  reload: () => void;
  openWork: (item: WorkItem) => void;
  openMatter: (matter: MatterRef) => void;
  request: AuthorizedRequest;
  memberId: string;
  subjectKey: string;
  active: boolean;
  available: () => boolean;
  deactivate: { current: (() => void) | null };
  backHandler?: { current: (() => boolean) | null };
  capabilities?: readonly string[];
}) {
  const canReassign =
    capabilities === undefined
      ? true
      : capabilities.includes("matters:write") ||
        capabilities.includes("tasks:write");
  const [segment, setSegment] = useState("due");
  const live = useRef({ active, available });
  live.current = { active, available };
  const current = () => live.current.active && live.current.available();
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={{ gap: 4 }}>
        <Text style={styles.sectionLabel}>CHAMBERS QUEUE</Text>
        <Text
          testID="screen-work"
          accessibilityRole="header"
          style={styles.title}
        >
          Work
        </Text>
      </View>
      <NativeSegments
        label="Work view"
        value={segment}
        onChange={(value) => {
          if (!current() || value === segment) return;
          deactivate.current?.();
          setSegment(value);
        }}
        options={[
          { value: "due", label: "Task queue" },
          { value: "reviews", label: "Reviews" },
        ]}
      />
      {segment === "due" && active ? (
        <MatterTaskQueue
          key={`${subjectKey}:${memberId}`}
          request={request}
          memberId={memberId}
          subjectKey={subjectKey}
          available={current}
          deactivate={deactivate}
          openMatter={openMatter}
          backHandler={backHandler}
          canReassign={canReassign}
        />
      ) : segment === "reviews" ? (
        <ResourceView resource={resource} reload={reload}>
          {(today) => {
            const stream = today.streams.find(
              (item) => item.key === "drafts_in_review",
            )!;
            return (
              <>
                <Text style={styles.sectionLabel}>VISIBLE DRAFT REVIEWS</Text>
                {stream.items.length ? (
                  stream.items.map((item) => (
                    <WorkRow
                      key={item.id}
                      item={item}
                      onPress={() => {
                        if (current()) openWork(item);
                      }}
                    />
                  ))
                ) : (
                  <Empty
                    title="No items returned"
                    message="This bounded feed returned no drafts in review."
                  />
                )}
                {stream.truncated ? (
                  <View style={styles.alertBox}>
                    <Text style={[styles.body, { color: colors.warning }]}>
                      More drafts exist than this bounded feed returns. Open a
                      matter to view all of its drafts.
                    </Text>
                  </View>
                ) : null}
                <View style={styles.surfaceInset}>
                  <Text style={styles.label}>
                    Tap any draft to open its current server-owned version,
                    review findings, and update status.
                  </Text>
                </View>
                <NativeButton
                  label="Reload work"
                  onPress={() => {
                    if (current()) reload();
                  }}
                  secondary
                />
              </>
            );
          }}
        </ResourceView>
      ) : null}
    </ScrollView>
  );
}
function MatterTaskQueue({
  request,
  memberId,
  subjectKey,
  available,
  deactivate,
  openMatter,
  backHandler,
  canReassign,
}: {
  request: AuthorizedRequest;
  memberId: string;
  subjectKey: string;
  available: () => boolean;
  deactivate: { current: (() => void) | null };
  openMatter: (matter: MatterRef) => void;
  backHandler?: { current: (() => boolean) | null };
  canReassign: boolean;
}) {
  const [entry, setEntry] = useState<QueueEntry | null>(null);
  const authority = useRef({ request, subjectKey, available });
  authority.current = { request, subjectKey, available };
  const admitted = (owned: QueueEntry) =>
    authority.current.request === owned.request &&
    authority.current.subjectKey === owned.subjectKey &&
    authority.current.available() &&
    AppState.currentState === "active";
  useEffect(() => {
    const owned: QueueEntry = {
      request,
      subjectKey,
      controller: createMatterWorkQueueController(
        createMatterWorkQueueRepository(request, memberId),
        () => admitted(owned),
      ),
    };
    setEntry(owned);
    const suspend = () => owned.controller.suspend();
    deactivate.current = suspend;
    const update = (state: typeof AppState.currentState) => {
      if (state === "active" && admitted(owned)) {
        if (owned.controller.activate())
          void owned.controller.firstPage(owned.controller.getSnapshot());
      } else suspend();
    };
    const subscription = AppState.addEventListener("change", update);
    update(AppState.currentState);
    return () => {
      subscription.remove();
      if (deactivate.current === suspend) deactivate.current = null;
      owned.controller.dispose();
    };
  }, [request, subjectKey, memberId, deactivate]);
  return entry && admitted(entry) ? (
    <QueuePanel
      entry={entry}
      memberId={memberId}
      current={() => admitted(entry)}
      openMatter={openMatter}
      backHandler={backHandler}
      canReassign={canReassign}
    />
  ) : null;
}
const ownershipLabel: Record<QueueOwnership, string> = {
  mine: "Assigned to you",
  team: "Assigned to another member of your active teams",
  unassigned: "Unassigned",
};
function QueuePanel({
  entry,
  memberId,
  current,
  openMatter,
  backHandler,
  canReassign,
}: {
  entry: QueueEntry;
  memberId: string;
  current: () => boolean;
  openMatter: (matter: MatterRef) => void;
  backHandler?: { current: (() => boolean) | null };
  canReassign: boolean;
}) {
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const [reassignFeedback, setReassignFeedback] = useState<string | null>(null);
  const reassignBusyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const controller = entry.controller;
  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const selectedTaskId = view.selected?.id ?? null;
  useEffect(() => {
    setReassignFeedback(null);
    setReassignOpen(false);
  }, [selectedTaskId]);
  const latest = useRef({ controller, view, current });
  latest.current = { controller, view, current };
  const live = () =>
    latest.current.controller === controller &&
    latest.current.view === view &&
    controller.current(view) &&
    latest.current.current();
  useEffect(() => {
    if (!backHandler) return () => {};
    const handleBack = () => {
      const snap = latest.current;
      if (
        snap.view.phase === "detail" &&
        snap.controller.current(snap.view) &&
        snap.current()
      ) {
        snap.controller.backToPage(snap.view);
        return true;
      }
      return false;
    };
    backHandler.current = handleBack;
    return () => {
      if (backHandler.current === handleBack) backHandler.current = null;
    };
  }, [backHandler, controller]);
  const select = (
    ownership: QueueOwnership,
    dates: typeof view.filter.dates,
  ) => {
    if (live()) void controller.select(view, { ownership, dates });
  };
  return (
    <View testID="matter-task-queue" style={{ gap: 12 }}>
      <View style={[styles.card, { gap: 10 }]}>
        <Text style={styles.muted}>
          Open Matter tasks. IP work and hearing schedules have separate views.
        </Text>
        <NativeSegments
          label="Task ownership"
          value={view.filter.ownership}
          onChange={(value) => {
            if (
              ["mine", "team", "unassigned"].includes(value) &&
              value !== view.filter.ownership
            )
              select(value as QueueOwnership, view.filter.dates);
          }}
          options={[
            { value: "mine", label: "Mine" },
            { value: "team", label: "Team" },
            { value: "unassigned", label: "Unassigned" },
          ]}
        />
        <Text testID="queue-ownership-meaning" style={styles.label}>
          {view.filter.ownership === "team"
            ? "Tasks assigned to other members of your active teams. Your own and unassigned tasks are excluded. Matter access is still required."
            : ownershipLabel[view.filter.ownership]}
        </Text>
        <NativeSegments
          label="Task dates"
          value={view.filter.dates}
          onChange={(value) => {
            if (
              ["all", "dated", "undated"].includes(value) &&
              value !== view.filter.dates
            )
              select(view.filter.ownership, value as typeof view.filter.dates);
          }}
          options={[
            { value: "all", label: "All dates" },
            { value: "dated", label: "Dated" },
            { value: "undated", label: "Undated" },
          ]}
        />
      </View>
      {view.phase === "loading" ? (
        <View style={[styles.card, { gap: 10 }]}>
          <NativeProgress />
          <Text style={styles.muted}>Loading current work</Text>
        </View>
      ) : null}
      {view.phase === "ready" && view.page ? (
        <>
          {view.page.items.length ? (
            view.page.items.map((item) => (
              <RecordRow
                key={item.id}
                title={item.title}
                subtitle={`${item.matter.matter_code} · ${item.matter.title}`}
                meta={`${item.due_on ? displayDay(item.due_on) : "No due date"} · ${formatEnumLabel(item.status)} · ${formatEnumLabel(item.priority)} priority · ${ownershipLabel[view.filter.ownership]}`}
                testID={`queue-task-${item.id}`}
                onPress={() => {
                  if (live()) void controller.showTask(view, item);
                }}
              />
            ))
          ) : (
            <Empty
              title="No matching tasks"
              message="The current server page contains no open Matter tasks for this ownership and date view."
            />
          )}
          <View style={styles.surfaceInset}>
            <Text style={styles.label}>
              This page reflects current work when loaded. Reload the first page
              to include work added or moved earlier.
            </Text>
          </View>
          {view.page.next_cursor ? (
            <NativeButton
              label="Next page"
              testID="queue-next"
              disabled={view.busy}
              onPress={() => {
                if (live()) void controller.nextPage(view);
              }}
            />
          ) : (
            <Text style={styles.label}>No next page was returned.</Text>
          )}
        </>
      ) : null}
      {view.phase === "detail" && view.selected ? (
        <View testID="queue-task-detail" style={[styles.card, { gap: 10 }]}>
          <Text style={styles.sectionLabel}>TASK RECORD</Text>
          <Text
            testID="queue-task-title"
            accessibilityRole="header"
            style={styles.heading}
          >
            {view.selected.title}
          </Text>
          <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
            <Text style={styles.status}>
              {formatEnumLabel(view.selected.status)}
            </Text>
            <Text style={styles.status}>
              {formatEnumLabel(view.selected.priority)} priority
            </Text>
          </View>
          <Fact
            testID="queue-task-matter"
            label="Matter"
            value={`${view.selected.matter.matter_code} · ${view.selected.matter.title}`}
          />
          <Fact
            testID="queue-task-id"
            label="Task ID"
            value={view.selected.id}
            mono
          />
          <Fact
            testID="queue-task-status"
            label="Status"
            value={formatEnumLabel(view.selected.status)}
          />
          <Fact
            testID="queue-task-priority"
            label="Priority"
            value={formatEnumLabel(view.selected.priority)}
          />
          <Fact
            testID="queue-task-due"
            label="Due date"
            value={
              view.selected.due_on
                ? displayDay(view.selected.due_on)
                : "No due date recorded"
            }
          />
          <Fact
            testID="queue-task-assignment"
            label="Assignment"
            value={ownershipLabel[view.filter.ownership]}
          />
          <Fact
            testID="queue-task-created"
            label="Created (UTC)"
            value={view.selected.created_at}
            mono
          />
          <Fact
            testID="queue-task-updated"
            label="As loaded: updated (UTC)"
            value={view.selected.updated_at}
            mono
          />
          <Fact
            testID="queue-task-lifecycle"
            label="Matter lifecycle version as loaded"
            value={String(view.selected.matter.lifecycle_version)}
            mono
          />
          <View style={styles.surfaceInset}>
            <Text style={styles.label}>
              These are the task facts returned by a fresh read of this queue
              page. Opening matter work loads the matter's Work tab separately;
              that bounded workspace may not include this task.
            </Text>
          </View>
          {reassignFeedback ? (
            <Text style={styles.status}>{reassignFeedback}</Text>
          ) : null}
          <View style={{ gap: 10 }}>
            {canReassign ? (
              <NativeButton
                testID="queue-task-reassign"
                label={reassigning ? "Reassigning..." : "Reassign task"}
                disabled={reassigning}
                secondary
                onPress={() => {
                  setReassignFeedback(null);
                  setReassignOpen(true);
                }}
              />
            ) : null}
            <NativeButton
              label="Open matter work"
              testID="queue-open-matter"
              onPress={() => {
                if (live())
                  controller.openMatter(view, (item) => openMatter(item.matter));
              }}
            />
            <NativeButton
              label="Back to page"
              testID="queue-back"
              onPress={() => {
                if (live()) controller.backToPage(view);
              }}
              secondary
            />
          </View>
          {canReassign && reassignOpen && RecordPickerSheet ? (
            <RecordPickerSheet
              testID="queue-task-reassign-picker"
              visible={reassignOpen}
              title="Reassign task"
              subtitle="Pick a teammate or clear to leave this task unassigned."
              searchPlaceholder="Search teammates..."
              selectedId={view.selected.owner_membership_id ?? null}
              selectedLabel={
                view.selected.owner_membership_id
                  ? view.selected.owner_membership_id === memberId
                    ? "Assigned to you"
                    : "Assigned team member"
                  : null
              }
              allowClear
              allowClearWhenUnselected={false}
              clearLabel="Unassign task"
              loadPage={async (query, _cursor, signal) => {
                const raw = await entry.request<{
                  users?: {
                    membership_id?: string;
                    full_name?: string;
                    email?: string;
                    role?: string;
                    membership_active?: boolean;
                    user_active?: boolean;
                  }[];
                }>("/api/companies/current/users", { method: "GET", signal });
                const users = Array.isArray(raw?.users) ? raw.users : [];
                const needle = query.trim().toLowerCase();
                const activeUsers = users.filter(
                  (u) =>
                    typeof u.membership_id === "string" &&
                    u.membership_id.trim().length > 0 &&
                    u.membership_active !== false &&
                    u.user_active !== false,
                );
                const filtered = needle
                  ? activeUsers.filter(
                      (u) =>
                        String(u.full_name ?? "").toLowerCase().includes(needle) ||
                        String(u.email ?? "").toLowerCase().includes(needle),
                    )
                  : activeUsers;
                return {
                  items: filtered.map((u) => {
                    const id = String(u.membership_id);
                    const name = String(u.full_name || u.email || "Member");
                    return {
                      id,
                      title: id === memberId ? `${name} (You)` : name,
                      subtitle: [
                        u.role ? formatEnumLabel(u.role) : null,
                        u.email || null,
                      ]
                        .filter(Boolean)
                        .join(" · "),
                      badgeStatus: "active",
                    };
                  }),
                  nextCursor: null,
                };
              }}
              onSelect={async (option) => {
                const selected = view.selected;
                if (!selected || reassignBusyRef.current) return;
                reassignBusyRef.current = true;
                setReassigning(true);
                setReassignFeedback(null);
                try {
                  await entry.request<unknown>(
                    `/api/matters/${encodeURIComponent(selected.matter.id)}/tasks/${encodeURIComponent(selected.id)}`,
                    {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        owner_membership_id: option.id,
                        expected_updated_at: selected.updated_at,
                        expected_lifecycle_version:
                          selected.matter.lifecycle_version,
                      }),
                    },
                  );
                  if (!mountedRef.current) return;
                  setReassignFeedback(`Task assigned to ${option.title}.`);
                  if (live()) void controller.firstPage(view);
                } catch (err) {
                  if (mountedRef.current)
                    setReassignFeedback(workErrorMessage(err));
                } finally {
                  reassignBusyRef.current = false;
                  if (mountedRef.current) setReassigning(false);
                }
              }}
              onClear={async () => {
                const selected = view.selected;
                if (!selected || reassignBusyRef.current) return;
                reassignBusyRef.current = true;
                setReassigning(true);
                setReassignFeedback(null);
                try {
                  await entry.request<unknown>(
                    `/api/matters/${encodeURIComponent(selected.matter.id)}/tasks/${encodeURIComponent(selected.id)}`,
                    {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        owner_membership_id: null,
                        expected_updated_at: selected.updated_at,
                        expected_lifecycle_version:
                          selected.matter.lifecycle_version,
                      }),
                    },
                  );
                  if (!mountedRef.current) return;
                  setReassignFeedback("Task marked unassigned.");
                  if (live()) void controller.firstPage(view);
                } catch (err) {
                  if (mountedRef.current)
                    setReassignFeedback(workErrorMessage(err));
                } finally {
                  reassignBusyRef.current = false;
                  if (mountedRef.current) setReassigning(false);
                }
              }}
              onClose={() => setReassignOpen(false)}
            />
          ) : null}
        </View>
      ) : null}
      {view.phase === "stale" ? (
        <View style={styles.alertBox}>
          <Text
            testID="queue-stale"
            accessibilityRole="alert"
            style={styles.body}
          >
            Work or access changed. The old page and task have been cleared. Load
            the first page to continue.
          </Text>
        </View>
      ) : null}
      {view.failure ? (
        <View style={styles.alertDangerBox} accessibilityRole="alert">
          <Text style={[styles.heading, { color: colors.danger }]}>
            {view.failure.title}
          </Text>
          <Text style={styles.body}>{view.failure.message}</Text>
        </View>
      ) : null}
      {view.phase !== "inactive" ? (
        <NativeButton
          label="First page"
          testID="queue-first"
          disabled={view.busy}
          onPress={() => {
            if (live()) void controller.firstPage(view);
          }}
          secondary
        />
      ) : (
        <Text style={styles.muted}>
          Work is cleared while this view is inactive.
        </Text>
      )}
    </View>
  );
}
