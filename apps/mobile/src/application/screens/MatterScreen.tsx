import { useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { Empty, Fact, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  SheetModal,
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
import { mutationFailureMessage, type Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useResource } from "../useResource";
import type { ResourceCacheAdapter } from "../useResource";

import type {
  CanonicalMatterSection,
  MatterSection,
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
} from "./MatterExtendedTabs";

function normalizeMatterSection(section: MatterSection): CanonicalMatterSection {
  if (section === "Summary") return "Overview";
  if (section === "Files") return "Documents";
  if (section === "Work") return "Tasks";
  return section;
}

type ActivitySubView = "feed" | "timeline" | "notices" | "comms";

const MATTER_TABS: {
  value: CanonicalMatterSection;
  label: string;
  testID: string;
}[] = [
  { value: "Overview", label: "Overview", testID: "matter-overview" },
  { value: "Hearings", label: "Hearings", testID: "matter-hearings" },
  { value: "Documents", label: "Documents", testID: "matter-files" },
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
  matterId,
  initialSection,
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
  matterId: string;
  initialSection: MatterSection;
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
  const [activitySub, setActivitySub] = useState<ActivitySubView>("feed");
  const [limit, setLimit] = useState(50);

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

  const selectSection = (next: CanonicalMatterSection) => {
    const apply = () => {
      setStatutesOpen(false);
      setSection(next);
      setLimit(50);
      onSectionChange(next);
      if (next !== "Documents") files.onClearSelectedFile();
    };
    if (section === "Documents" && files.guard.current) {
      files.guard.current(apply);
    } else {
      apply();
    }
  };

  return (
    <ScrollView
      testID="matter-detail"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={data.resource.state === "loading"}
          onRefresh={() => {
            if (section === "Documents" && files.guard.current) {
              files.guard.current(data.reload);
            } else {
              data.reload();
            }
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <ResourceView resource={data.resource} reload={data.reload}>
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
              }}
            >
              <Text
                testID="matter-code"
                style={[styles.mono, { color: colors.brand, fontFamily: fonts.sansBold }]}
              >
                {workspace.matter.matter_code}
              </Text>
              <StatusMarker status={workspace.matter.status} />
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
              />
            ) : section === "Documents" ? (
              <View style={{ gap: 16 }}>
                <FilesScreen {...files} />
                <MatterDrafts
                  repository={repository}
                  parity={parity}
                  canWrite={canWrite && canAddNote(workspace.matter)}
                  matterId={matterId}
                  openDraft={openDraft}
                />
              </View>
            ) : section === "Tasks" ? (
              <MatterQuickWork
                repository={repository}
                matterId={matterId}
                canWrite={canWrite}
                openQuickWork={openQuickWork}
                openHearingPack={openHearingPack}
                focus="tasks"
              />
            ) : section === "Billing" ? (
              parity ? (
                <MatterBillingPanel
                  matterId={matterId}
                  parity={parity}
                  dec22={dec22}
                  canWrite={canWrite}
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
                  <MatterTimelinePanel matterId={matterId} parity={parity} />
                ) : parity && activitySub === "notices" ? (
                  <MatterNoticesInline
                    matterId={matterId}
                    parity={parity}
                    capabilities={capabilities}
                    onOpenMatter={(m) => openMatter?.(m)}
                  />
                ) : parity && activitySub === "comms" ? (
                  <MatterCommsPanel
                    matterId={matterId}
                    parity={parity}
                    canWrite={canWrite}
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
              onPress={() => {
                if (section === "Documents" && files.guard.current) {
                  files.guard.current(data.reload);
                } else {
                  data.reload();
                }
              }}
              secondary
            />
          </>
        )}
      </ResourceView>
    </ScrollView>
  );
}

function MatterQuickWork({
  repository,
  matterId,
  canWrite,
  openQuickWork,
  openHearingPack,
  focus = "all",
}: {
  repository: Repository;
  matterId: string;
  canWrite: boolean;
  openQuickWork: (matter: Matter, target: QuickTarget) => void;
  openHearingPack: (hearingId: string) => void;
  focus?: "all" | "tasks" | "hearings";
}) {
  const [limit, setLimit] = useState(50);
  const current = useResource(`quick-work:${matterId}`, (signal) =>
    repository.quickWork.load(matterId, signal),
  );
  const showTasks = focus !== "hearings";
  const showHearings = focus !== "tasks";
  return (
    <ResourceView resource={current.resource} reload={current.reload}>
      {(snapshot) => {
        const mayWrite = canWrite && canAddNote(snapshot.matter);
        return (
          <View style={{ gap: 12 }}>
            {showTasks ? (
              <>
                <SectionRule
                  title="Matter tasks"
                  count={snapshot.tasks.length}
                  icon="checkbox-outline"
                />
                {snapshot.tasks.length ? (
                  snapshot.tasks.slice(0, limit).map((record) => (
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
                    title="No tasks returned"
                    message="No tasks were returned for this Matter."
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
  parity,
  canWrite,
  matterId,
  openDraft,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  canWrite?: boolean;
  matterId: string;
  openDraft: (id: string) => void;
}) {
  const drafts = useResource(`matter-drafts:${matterId}`, (signal) =>
    repository.drafts(matterId, signal),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [draftType] = useState<"brief" | "memo" | "notice" | "reply" | "other">("brief");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleCreateManual = async () => {
    if (!parity) return;
    if (title.trim().length < 3) {
      setErr("Enter a draft title (at least 3 characters).");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const created = await parity.createDraft(matterId, {
        title: title.trim(),
        draft_type: draftType,
        body: body.trim() || null,
      });
      setCreateOpen(false);
      setTitle("");
      setBody("");
      drafts.reload();
      openDraft(created.id);
    } catch (e) {
      setErr(mutationFailureMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <SectionRule
        title="Drafts"
        count={drafts.resource.state === "ready" ? drafts.resource.data.length : undefined}
        icon="document-text-outline"
        action={
          parity && canWrite ? (
            <ActionChip
              testID="matter-new-manual-draft"
              label="New draft"
              icon="add-outline"
              variant="secondary"
              onPress={() => {
                setErr(null);
                setCreateOpen(true);
              }}
            />
          ) : undefined
        }
      />
      <ResourceView resource={drafts.resource} reload={drafts.reload}>
        {(value) =>
          value.length ? (
            value.map((draft) => (
              <RecordRow
                key={draft.id}
                title={draft.title}
                accentColor={colors.brand}
                badge={<StatusMarker status={draft.status} />}
                meta={formatEnumLabel(draft.status)}
                onPress={() => openDraft(draft.id)}
              />
            ))
          ) : (
            <Text style={styles.muted}>No drafts returned.</Text>
          )
        }
      </ResourceView>
      <SheetModal
        testID="matter-create-draft-sheet"
        visible={createOpen}
        title="Create Draft from Scratch"
        subtitle="Start an empty draft or enter manual text immediately without AI generation."
        onClose={() => {
          if (!saving) setCreateOpen(false);
        }}
      >
        <FocusedInput
          testID="matter-draft-title-input"
          label="Draft Title *"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Written Statement / Rejoinder / Legal Notice"
        />
        <FocusedInput
          testID="matter-draft-body-input"
          label="Initial Draft Body (optional)"
          value={body}
          onChangeText={setBody}
          placeholder="Write manually or leave blank to draft later..."
          multiline
          minHeight={140}
        />
        {err ? <InlineBanner tone="danger" message={err} /> : null}
        <ActionChip
          testID="matter-draft-create-submit"
          label={saving ? "Creating..." : "Create Draft"}
          icon="checkmark-outline"
          variant="primary"
          disabled={saving}
          fullWidth
          onPress={() => void handleCreateManual()}
        />
      </SheetModal>
    </View>
  );
}
