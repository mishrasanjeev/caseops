import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { Empty, Fact, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  FilterChipRow,
  HorizontalTabStrip,
  RegisterHeader,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  eventKindColor,
  formatEnumLabel,
} from "../../components/BoundRegister";
import { colors, fonts, radii, styles } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import { canAddNote, displayDay } from "../../domain/contracts";
import type { Matter, MatterRef, Workspace } from "../../domain/contracts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import { quickEditable } from "../../domain/quick-work";
import type { QuickTarget } from "../../domain/quick-work";
import { type Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import type { RequestBytes } from "../../viewer/contracts";
import { useResource } from "../useResource";
import type { ResourceCacheAdapter } from "../useResource";

import {
  normalizeMatterSection,
  type CanonicalMatterSection,
  type MatterSection,
} from "../types";
import { HearingVcLinkPanel } from "./CourtIntelScreens";
import { FilesScreen } from "./FilesScreen";
import type { FilesScreenProps } from "./FilesScreen";
import {
  MatterBillingPanel,
  MatterCommsPanel,
  MatterNoticesInline,
  MatterStatutesPanel,
  MatterStrategyAiPanel,
  MatterTimelinePanel,
  shareRenditionPdf,
} from "./MatterExtendedTabs";

type ActivitySubView = "feed" | "timeline" | "notices" | "comms";

const MATTER_TABS: {
  value: CanonicalMatterSection;
  label: string;
  testID: string;
}[] = [
  { value: "Overview", label: "Overview", testID: "matter-overview" },
  { value: "Hearings", label: "Hearings", testID: "matter-hearings" },
  { value: "Documents", label: "Documents", testID: "matter-files" },
  { value: "Drafts", label: "Drafts", testID: "matter-drafts" },
  { value: "Tasks", label: "Tasks", testID: "matter-work" },
  { value: "Billing", label: "Billing", testID: "matter-billing" },
  { value: "Insights", label: "Insights", testID: "matter-insights" },
  { value: "Activity", label: "Activity", testID: "matter-activity" },
];

export function MatterScreen({
  repository,
  parity,
  dec22,
  asyncJobs,
  requestBytes,
  matterId,
  initialSection,
  initialActivitySub,
  canWrite,
  capabilities,
  addNote,
  reportNote,
  reportAuthor,
  currentMembershipId,
  openDraft,
  openQuickWork,
  openCounsel,
  openRecommendations,
  openHearingPack,
  openAssistantForMatter,
  openMatter,
  files,
  onSectionChange,
  backHandler,
  cacheAdapter,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  requestBytes?: RequestBytes;
  matterId: string;
  initialSection: MatterSection;
  initialActivitySub?: ActivitySubView;
  canWrite: boolean;
  capabilities?: string[];
  addNote: (matter: Matter) => void;
  reportNote?: (id: string) => void;
  reportAuthor?: (id: string, membershipId: string) => void;
  currentMembershipId?: string;
  openDraft: (id: string) => void;
  openQuickWork: (matter: Matter, target: QuickTarget) => void;
  openCounsel: () => void;
  openRecommendations: () => void;
  openHearingPack: (hearingId: string) => void;
  openAssistantForMatter?: (matter: { id: string; title: string }) => void;
  openMatter?: (matter: MatterRef) => void;
  files: FilesScreenProps;
  onSectionChange: (section: MatterSection) => void;
  backHandler?: { current: (() => boolean) | null };
  cacheAdapter?: ResourceCacheAdapter<Workspace>;
}) {
  const [section, setSection] = useState<CanonicalMatterSection>(
    normalizeMatterSection(initialSection),
  );
  const [statutesOpen, setStatutesOpen] = useState(false);
  const [activitySub, setActivitySub] = useState<ActivitySubView>(
    initialActivitySub ?? "feed",
  );
  const [limit, setLimit] = useState(50);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    setSection(normalizeMatterSection(initialSection));
    setStatutesOpen(false);
  }, [initialSection]);

  useEffect(() => {
    if (initialActivitySub) {
      setActivitySub(initialActivitySub);
    }
  }, [initialActivitySub]);

  const backState = useRef({ statutesOpen, section });
  backState.current = { statutesOpen, section };
  useEffect(() => {
    if (!backHandler) return undefined;
    const handleBack = () => {
      const current = backState.current;
      if (current.statutesOpen) {
        setStatutesOpen(false);
        return true;
      }
      return false;
    };
    backHandler.current = handleBack;
    return () => {
      if (backHandler.current === handleBack) backHandler.current = null;
    };
  }, [backHandler]);

  const data = useResource(
    `workspace:${matterId}`,
    (signal) => repository.workspace(matterId, signal),
    true,
    cacheAdapter,
  );

  // UDAY-12: Reloading Matter/Documents keeps FilesScreen mounted with warm cache
  // and must never latch the leave-guard popup ("File action in progress").
  const reloadMatter = useCallback(() => {
    setReloadNonce((n) => n + 1);
    data.reload();
  }, [data]);

  const handleOpenRenditionPdf = useCallback(
    async (payload: {
      filename: string;
      bytes: Uint8Array;
      renditionId: string;
      attachmentId: string;
    }) => {
      if (typeof shareRenditionPdf === "function") {
        await shareRenditionPdf(payload);
      } else {
        payload.bytes.fill(0);
      }
    },
    [],
  );

  const selectSection = (next: CanonicalMatterSection) => {
    // UDAY-12: Short-circuit re-tapping the active section (e.g. "Documents")
    // so the Files leave-guard never falsely pops up.
    if (next === section && !statutesOpen) return;
    const apply = () => {
      setStatutesOpen(false);
      setSection(next);
      setLimit(50);
      onSectionChange(next);
      if (next !== "Documents") files.onClearSelectedFile();
    };
    if (section === "Documents" && next !== "Documents" && files.guard.current) {
      files.guard.current(apply);
    } else {
      apply();
    }
  };

  const isRefreshing =
    data.resource.state === "loading" ||
    (data.resource.state === "ready" && Boolean(data.resource.refreshing));

  return (
    <ScrollView
      testID="matter-detail"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={reloadMatter}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <ResourceView resource={data.resource} reload={reloadMatter}>
        {(workspace) => (
          <>
            <RegisterHeader
              eyebrow={workspace.matter.court_name || "Matter"}
              title={workspace.matter.title}
              editorial
              action={
                openAssistantForMatter ? (
                  <ActionChip
                    label="Ask AI"
                    icon="chatbubbles-outline"
                    variant="secondary"
                    onPress={() =>
                      openAssistantForMatter({
                        id: workspace.matter.id,
                        title: workspace.matter.title,
                      })
                    }
                  />
                ) : undefined
              }
            />
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <Text
                testID="matter-code"
                style={[
                  styles.mono,
                  {
                    color: colors.brand,
                    fontFamily: fonts.sansBold,
                    flex: 1,
                    minWidth: 0,
                  },
                ]}
              >
                {workspace.matter.matter_code}
              </Text>
              <View style={{ flexShrink: 0 }}>
                <StatusMarker status={workspace.matter.status} />
              </View>
            </View>

            <HorizontalTabStrip
              value={section}
              onChange={selectSection}
              tabs={MATTER_TABS}
            />

            {statutesOpen && parity ? (
              <View style={{ gap: 12 }}>
                <ActionChip
                  testID="matter-statutes-back"
                  label="Back to overview"
                  icon="arrow-back-outline"
                  variant="outline"
                  onPress={() => setStatutesOpen(false)}
                />
                <MatterStatutesPanel
                  matterId={matterId}
                  parity={parity}
                  canWrite={canWrite}
                  reloadNonce={reloadNonce}
                />
              </View>
            ) : section === "Overview" ? (
              <>
                <SurfaceCard accentColor={colors.brand}>
                  <Fact label="Client" value={workspace.matter.client_name} />
                  <Fact
                    label="Claim amount"
                    testID="matter-claim-amount"
                    value={
                      workspace.matter.claim === null
                        ? "Not available from this service"
                        : workspace.matter.claim.amountMinor === null
                          ? null
                          : `${workspace.matter.claim.currency} ${workspace.matter.claim.amountMinor} minor units`
                    }
                  />
                  <Fact
                    label="Claim notes"
                    testID="matter-claim-notes"
                    value={
                      workspace.matter.claim === null
                        ? "Not available from this service"
                        : workspace.matter.claim.notes
                    }
                  />
                  <View
                    testID="matter-tags"
                    style={[styles.divider, { gap: 6, paddingVertical: 10 }]}
                  >
                    <Text style={styles.label}>Tags</Text>
                    {workspace.matter.tags === null ? (
                      <Text style={styles.body}>Not available from this service</Text>
                    ) : workspace.matter.tags.length === 0 ? (
                      <Text style={styles.body}>No tags</Text>
                    ) : (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                        {workspace.matter.tags.map((tag) => (
                          <Text
                            key={tag.id}
                            selectable
                            style={[
                              styles.body,
                              {
                                backgroundColor: colors.tonal,
                                color: colors.brand,
                                fontFamily: fonts.sansMedium,
                                fontSize: 13,
                                paddingHorizontal: 10,
                                paddingVertical: 3,
                                borderRadius: radii.pill,
                                overflow: "hidden",
                              },
                            ]}
                          >
                            {tag.name}
                          </Text>
                        ))}
                      </View>
                    )}
                  </View>
                </SurfaceCard>

                <SurfaceCard accentColor={colors.brand}>
                  <Fact
                    label="Next hearing"
                    value={
                      workspace.matter.next_hearing_on
                        ? displayDay(workspace.matter.next_hearing_on)
                        : null
                    }
                    mono
                  />
                  <Fact
                    label="Hearing source"
                    value={
                      workspace.matter.next_hearing_source === "manual"
                        ? "Manual date"
                        : workspace.matter.next_hearing_source
                          ? formatEnumLabel(workspace.matter.next_hearing_source)
                          : "Unknown"
                    }
                  />
                  <Text style={styles.label}>Source freshness unknown</Text>
                  <Fact label="Court" value={workspace.matter.court_name} />
                  {workspace.matter.court_forum_number ? (
                    <Fact
                      label="Court / Room No."
                      value={workspace.matter.court_forum_number}
                      mono
                    />
                  ) : null}
                  {workspace.matter.item_number ? (
                    <Fact
                      label="Item No."
                      value={workspace.matter.item_number}
                      mono
                    />
                  ) : null}
                  {workspace.matter.judge_name ? (
                    <Fact
                      label="Presiding Judge"
                      value={workspace.matter.judge_name}
                    />
                  ) : null}
                  {workspace.matter.filing_date ? (
                    <Fact
                      label="Date of filing"
                      value={displayDay(workspace.matter.filing_date)}
                      mono
                    />
                  ) : null}
                  <Fact
                    label="Case number"
                    value={workspace.matter.case_number}
                    mono
                  />
                  <Fact
                    label="Temporary e-case number"
                    value={workspace.matter.temporary_e_case_number}
                    mono
                  />
                  <Fact
                    label="Filing number"
                    value={workspace.matter.filing_number}
                    mono
                  />
                  <Fact label="CNR" value={workspace.matter.cnr_number} mono />
                  <Fact
                    label="Description"
                    value={workspace.matter.description}
                  />
                </SurfaceCard>

                {dec22 && workspace.matter.court_name ? (
                  <HearingVcLinkPanel
                    dec22={dec22}
                    courtName={workspace.matter.court_name}
                    courtroomNumber={workspace.matter.court_forum_number}
                    hearingDate={workspace.matter.next_hearing_on}
                    canManage={canWrite}
                  />
                ) : null}

                <View style={styles.row}>
                  {parity ? (
                    <ActionChip
                      testID="matter-overview-statutes"
                      label="Statutes"
                      icon="book-outline"
                      variant="outline"
                      onPress={() => setStatutesOpen(true)}
                    />
                  ) : null}
                  <ActionChip
                    testID="matter-counsel"
                    label="Counsel & spend"
                    icon="people-outline"
                    variant="outline"
                    onPress={openCounsel}
                  />
                  <ActionChip
                    testID="matter-recommendations"
                    label="Saved recommendations"
                    icon="sparkles-outline"
                    variant="outline"
                    onPress={openRecommendations}
                  />
                </View>
              </>
            ) : section === "Hearings" ? (
              <MatterQuickWork
                repository={repository}
                matterId={matterId}
                canWrite={canWrite}
                openQuickWork={openQuickWork}
                openHearingPack={openHearingPack}
                focus="hearings"
                reloadNonce={reloadNonce}
              />
            ) : section === "Documents" ? (
              <FilesScreen
                {...files}
                reloadNonce={reloadNonce}
                requestBytes={files.requestBytes ?? requestBytes}
                onOpenRenditionPdf={
                  files.onOpenRenditionPdf ?? handleOpenRenditionPdf
                }
              />
            ) : section === "Drafts" ? (
              <MatterDrafts
                repository={repository}
                matterId={matterId}
                openDraft={openDraft}
                reloadNonce={reloadNonce}
              />
            ) : section === "Tasks" ? (
              <MatterQuickWork
                repository={repository}
                matterId={matterId}
                canWrite={canWrite}
                currentMembershipId={currentMembershipId}
                openQuickWork={openQuickWork}
                openHearingPack={openHearingPack}
                focus="tasks"
                reloadNonce={reloadNonce}
              />
            ) : section === "Billing" ? (
              parity ? (
                <MatterBillingPanel
                  matterId={matterId}
                  parity={parity}
                  dec22={dec22}
                  canWrite={canWrite}
                  capabilities={capabilities}
                  requestBytes={requestBytes ?? files.requestBytes}
                  defaultClientName={workspace.matter.client_name}
                  reloadNonce={reloadNonce}
                />
              ) : (
                <Empty
                  icon="time-outline"
                  title="Billing unavailable"
                  message="Billing details require full workspace parity."
                />
              )
            ) : section === "Insights" ? (
              <View style={{ gap: 12 }}>
                {parity ? (
                  <MatterStrategyAiPanel
                    matterId={matterId}
                    parity={parity}
                    asyncJobs={asyncJobs}
                    canWrite={canWrite}
                    reloadNonce={reloadNonce}
                  />
                ) : null}
                <NativeButton
                  testID="matter-insights-recommendations"
                  label="Saved recommendations"
                  onPress={openRecommendations}
                  secondary
                />
              </View>
            ) : (
              <>
                {parity ? (
                  <FilterChipRow<ActivitySubView>
                    value={activitySub}
                    onChange={setActivitySub}
                    options={[
                      { value: "feed", label: "Notes & activity", testID: "matter-activity-feed" },
                      { value: "timeline", label: "Timeline", testID: "matter-activity-timeline" },
                      { value: "notices", label: "Notices", testID: "matter-activity-notices" },
                      { value: "comms", label: "Communications", testID: "matter-activity-comms" },
                    ]}
                  />
                ) : null}
                {parity && activitySub === "timeline" ? (
                  <MatterTimelinePanel
                    matterId={matterId}
                    parity={parity}
                    reloadNonce={reloadNonce}
                  />
                ) : parity && activitySub === "notices" ? (
                  <MatterNoticesInline
                    matterId={matterId}
                    parity={parity}
                    capabilities={capabilities}
                    requestBytes={requestBytes ?? files.requestBytes}
                    onOpenMatter={(m) => openMatter?.(m)}
                  />
                ) : parity && activitySub === "comms" ? (
                  <MatterCommsPanel
                    matterId={matterId}
                    parity={parity}
                    canWrite={canWrite}
                    capabilities={capabilities}
                    reloadNonce={reloadNonce}
                  />
                ) : (
                  <>
                    <SectionRule
                      title="Notes"
                      count={workspace.notes.length}
                      icon="document-text-outline"
                    />
                    {workspace.notes.length ? (
                      workspace.notes.slice(0, limit).map((note) => (
                        <SurfaceCard
                          key={note.id}
                          testID={`note-${note.id}`}
                          accentColor={colors.brand}
                        >
                          <Text
                            testID={`note-body-${note.id}`}
                            selectable
                            style={styles.body}
                          >
                            {note.body}
                          </Text>
                          <Text style={styles.label}>
                            {note.author_name || "Author not supplied"} ·{" "}
                            {note.created_at}
                          </Text>
                          <View style={styles.row}>
                            {reportNote ? (
                              <View style={{ flex: 1 }}>
                                <NativeButton
                                  testID={`note-report-${note.id}`}
                                  label="Report note"
                                  secondary
                                  onPress={() => reportNote(note.id)}
                                />
                              </View>
                            ) : null}
                            {reportAuthor &&
                            note.author_membership_id &&
                            note.author_membership_id !== currentMembershipId ? (
                              <View style={{ flex: 1 }}>
                                <NativeButton
                                  testID={`note-report-author-${note.id}`}
                                  label="Report note author"
                                  secondary
                                  onPress={() => {
                                    const author = note.author_membership_id;
                                    if (author) reportAuthor(note.id, author);
                                  }}
                                />
                              </View>
                            ) : null}
                          </View>
                        </SurfaceCard>
                      ))
                    ) : (
                      <Empty
                        icon="document-text-outline"
                        title="No notes recorded"
                        message="Notes saved against this matter appear here."
                      />
                    )}
                    {workspace.notes.length > limit ? (
                      <NativeButton
                        label="Show more notes"
                        onPress={() => setLimit((value) => value + 50)}
                        secondary
                      />
                    ) : null}
                    <SectionRule
                      title="Activity"
                      count={workspace.activity.length}
                      icon="time-outline"
                    />
                    {workspace.activity.length ? (
                      workspace.activity
                        .slice(0, limit)
                        .map((item) => (
                          <RecordRow
                            key={item.id}
                            title={item.title}
                            subtitle={item.detail}
                            meta={`${item.actor_name || "Actor not supplied"} · ${item.created_at}`}
                          />
                        ))
                    ) : (
                      <Text style={styles.muted}>No activity returned.</Text>
                    )}
                    {workspace.activity.length > limit ? (
                      <NativeButton
                        label="Show more activity"
                        onPress={() => setLimit((value) => value + 50)}
                        secondary
                      />
                    ) : null}
                  </>
                )}
              </>
            )}
            {!statutesOpen &&
            (section === "Overview" ||
              (section === "Activity" && activitySub === "feed")) ? (
              canWrite && canAddNote(workspace.matter) ? (
                <NativeButton
                  label="Add note"
                  testID="note-add"
                  onPress={() => addNote(workspace.matter)}
                />
              ) : (
                <Text style={styles.muted}>
                  {canAddNote(workspace.matter)
                    ? "This account has read-only access."
                    : "This matter is read-only. Lifecycle actions are not available on mobile."}
                </Text>
              )
            ) : null}
            <NativeButton
              label="Reload matter"
              testID="matter-reload"
              onPress={reloadMatter}
              secondary
            />
          </>
        )}
      </ResourceView>
    </ScrollView>
  );
}

type TaskAssigneeFilter = "all" | "mine" | "unassigned";

function MatterQuickWork({
  repository,
  matterId,
  canWrite,
  currentMembershipId,
  openQuickWork,
  openHearingPack,
  focus = "all",
  reloadNonce = 0,
}: {
  repository: Repository;
  matterId: string;
  canWrite: boolean;
  currentMembershipId?: string;
  openQuickWork: (matter: Matter, target: QuickTarget) => void;
  openHearingPack: (hearingId: string) => void;
  focus?: "all" | "tasks" | "hearings";
  reloadNonce?: number;
}) {
  const [limit, setLimit] = useState(50);
  const [assigneeFilter, setAssigneeFilter] =
    useState<TaskAssigneeFilter>("all");
  const current = useResource(
    `quick-work:${matterId}:${reloadNonce}`,
    (signal) => repository.quickWork.load(matterId, signal),
  );
  const showTasks = focus !== "hearings";
  const showHearings = focus !== "tasks";
  return (
    <ResourceView resource={current.resource} reload={current.reload}>
      {(snapshot) => {
        const mayWrite = canWrite && canAddNote(snapshot.matter);
        const filteredTasks = snapshot.tasks.filter((record) => {
          if (assigneeFilter === "unassigned") {
            return !record.owner_membership_id && !record.owner_name;
          }
          if (assigneeFilter === "mine") {
            return Boolean(
              currentMembershipId &&
                record.owner_membership_id === currentMembershipId,
            );
          }
          return true;
        });
        return (
          <View style={{ gap: 12 }}>
            {showTasks ? (
              <>
                <SectionRule
                  title="Matter tasks"
                  count={filteredTasks.length}
                  icon="checkbox-outline"
                />
                <FilterChipRow<TaskAssigneeFilter>
                  testID="matter-tasks-assignee-filter"
                  value={assigneeFilter}
                  onChange={setAssigneeFilter}
                  options={[
                    {
                      value: "all",
                      label: `All (${snapshot.tasks.length})`,
                      testID: "matter-tasks-filter-all",
                    },
                    {
                      value: "mine",
                      label: "Assigned to me",
                      testID: "matter-tasks-filter-mine",
                    },
                    {
                      value: "unassigned",
                      label: "Unassigned",
                      testID: "matter-tasks-filter-unassigned",
                    },
                  ]}
                />
                {filteredTasks.length ? (
                  filteredTasks.slice(0, limit).map((record) => (
                    <RecordRow
                      key={record.id}
                      testID={`task-${record.id}`}
                      title={record.fields.title || "Untitled task"}
                      subtitle={record.owner_name || "Unassigned"}
                      accentColor={eventKindColor("task")}
                      badge={<StatusMarker status={record.fields.status} />}
                      meta={`${record.fields.due_on ? displayDay(record.fields.due_on) : "No due date"}${mayWrite && quickEditable(record) ? "" : " · Read-only"}`}
                      onPress={
                        mayWrite && quickEditable(record)
                          ? () =>
                              openQuickWork(snapshot.matter, {
                                kind: "task",
                                id: record.id,
                              })
                          : undefined
                      }
                    />
                  ))
                ) : (
                  <Empty
                    icon="checkbox-outline"
                    title={
                      assigneeFilter === "all"
                        ? "No tasks returned"
                        : "No matching tasks"
                    }
                    message={
                      assigneeFilter === "all"
                        ? "No tasks were returned for this Matter."
                        : "Try switching the assignee filter to view other tasks."
                    }
                  />
                )}
                {mayWrite ? (
                  <NativeButton
                    testID="quick-task-add"
                    label="Add task"
                    onPress={() => openQuickWork(snapshot.matter, { kind: "task" })}
                  />
                ) : null}
              </>
            ) : null}
            {showHearings ? (
              <>
                <SectionRule
                  title="Hearings"
                  count={snapshot.hearings.length}
                  icon="hammer-outline"
                />
                {snapshot.hearings.length ? (
                  snapshot.hearings.slice(0, limit).map((record) => (
                    <View key={record.id} style={{ gap: 8 }}>
                      <RecordRow
                        key={record.id}
                        testID={`hearing-${record.id}`}
                        title={
                          record.fields.purpose || "Hearing purpose not recorded"
                        }
                        subtitle={record.fields.forum_name || "Forum not recorded"}
                        accentColor={eventKindColor("hearing")}
                        badge={<StatusMarker status={record.fields.status} />}
                        meta={`${displayDay(record.fields.hearing_on)}${mayWrite && quickEditable(record) ? "" : " · Read-only"}`}
                        onPress={
                          mayWrite && quickEditable(record)
                            ? () =>
                                openQuickWork(snapshot.matter, {
                                  kind: "hearing",
                                  id: record.id,
                                })
                            : undefined
                        }
                      />
                      <NativeButton
                        testID={`hearing-pack-open-${record.id}`}
                        label={`Existing pack: ${displayDay(record.fields.hearing_on)}`}
                        secondary
                        onPress={() => openHearingPack(record.id)}
                      />
                    </View>
                  ))
                ) : (
                  <Empty
                    icon="hammer-outline"
                    title="No hearings returned"
                    message="No hearings were returned for this Matter."
                  />
                )}
                {mayWrite ? (
                  <NativeButton
                    testID="quick-hearing-add"
                    label="Add hearing"
                    onPress={() =>
                      openQuickWork(snapshot.matter, { kind: "hearing" })
                    }
                  />
                ) : null}
              </>
            ) : null}
            {!mayWrite ? (
              <Text style={styles.muted}>
                Work is read-only for this account or Matter lifecycle.
              </Text>
            ) : null}
            {(showTasks && snapshot.tasks.length > limit) ||
            (showHearings && snapshot.hearings.length > limit) ? (
              <NativeButton
                label="Show more work records"
                testID="quick-work-more"
                onPress={() => setLimit((value) => value + 50)}
                secondary
              />
            ) : null}
            <Text style={styles.muted}>
              Retained lifecycle history and records without current version or
              reminder-plan support are read-only. Reload before editing changed
              work.
            </Text>
          </View>
        );
      }}
    </ResourceView>
  );
}

function MatterDrafts({
  repository,
  matterId,
  openDraft,
  reloadNonce = 0,
}: {
  repository: Repository;
  matterId: string;
  openDraft: (id: string) => void;
  reloadNonce?: number;
}) {
  const drafts = useResource(
    `matter-drafts:${matterId}:${reloadNonce}`,
    (signal) => repository.drafts(matterId, signal),
  );

  return (
    <View testID="matter-drafts-section" style={{ gap: 12 }}>
      <SectionRule
        title="Drafts"
        count={drafts.resource.state === "ready" ? drafts.resource.data.length : undefined}
        icon="document-text-outline"
      />
      <ResourceView resource={drafts.resource} reload={drafts.reload}>
        {(value) =>
          value.length ? (
            value.map((draft) => {
              const typeLabel = formatEnumLabel(draft.draft_type || "other");
              const revisionLabel = draft.current
                ? `Rev ${draft.current.revision}`
                : "No version";
              const updatedLabel =
                draft.updated_at && /^\d{4}-\d{2}-\d{2}/.test(draft.updated_at)
                  ? `Updated ${displayDay(draft.updated_at.slice(0, 10))}`
                  : null;
              return (
                <SurfaceCard
                  key={draft.id}
                  testID={`matter-draft-${draft.id}`}
                  accentColor={colors.brand}
                  onPress={() => openDraft(draft.id)}
                >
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
                      style={{
                        color: colors.ink,
                        fontFamily: fonts.sansBold,
                        fontSize: 15.5,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      {draft.title}
                    </Text>
                    <View style={{ flexShrink: 0 }}>
                      <StatusMarker status={draft.status} />
                    </View>
                  </View>
                  <Text style={styles.muted}>
                    {[typeLabel, revisionLabel, updatedLabel]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {draft.review_required ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      <StatusMarker status="warning" label="Review required" />
                    </View>
                  ) : null}
                </SurfaceCard>
              );
            })
          ) : (
            <Empty
              icon="document-text-outline"
              title="No generated drafts"
              message="Drafts generated for this matter appear here for review and revision."
            />
          )
        }
      </ResourceView>
    </View>
  );
}
