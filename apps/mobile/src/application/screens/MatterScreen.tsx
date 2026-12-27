import { useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton, NativeSegments } from "../../components/NativeControls";
import { Empty, Fact, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  ChamberIcon,
  FocusedInput,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  eventKindColor,
  formatEnumLabel,
  type IconName,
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

import type { MatterSection } from "../types";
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

type ExtendedSection =
  | "none"
  | "billing"
  | "comms"
  | "notices"
  | "timeline"
  | "statutes"
  | "strategy";

const EXTENDED_MODULES: {
  key: Exclude<ExtendedSection, "none">;
  label: string;
  subtitle: string;
  icon: IconName;
  accent: string;
}[] = [
  {
    key: "billing",
    label: "Billing & Time",
    subtitle: "Time entries, logged hours & matter invoices",
    icon: "time-outline",
    accent: colors.brand,
  },
  {
    key: "notices",
    label: "Notices",
    subtitle: "Received & sent notices linked to this matter",
    icon: "mail-unread-outline",
    accent: colors.warning,
  },
  {
    key: "comms",
    label: "Communications",
    subtitle: "Client calls, conferences, emails & counsel notes",
    icon: "chatbox-ellipses-outline",
    accent: colors.info,
  },
  {
    key: "timeline",
    label: "Timeline",
    subtitle: "Chronological court orders, hearings & filings",
    icon: "git-commit-outline",
    accent: colors.brand,
  },
  {
    key: "statutes",
    label: "Statutes",
    subtitle: "Linked bare act provisions & relevance notes",
    icon: "book-outline",
    accent: colors.info,
  },
  {
    key: "strategy",
    label: "Strategy & AI",
    subtitle: "Litigation plan & grounded AI recommendations",
    icon: "compass-outline",
    accent: colors.brand,
  },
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
  const [section, setSection] = useState<string>(initialSection),
    [extended, setExtended] = useState<ExtendedSection>("none"),
    [moreOpen, setMoreOpen] = useState(false),
    [limit, setLimit] = useState(50);
  const backState = useRef({ moreOpen, extended });
  backState.current = { moreOpen, extended };
  useEffect(() => {
    if (!backHandler) return undefined;
    const handleBack = () => {
      const current = backState.current;
      if (current.moreOpen) {
        setMoreOpen(false);
        return true;
      }
      if (current.extended !== "none") {
        setExtended("none");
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

  const activeExtendedMeta =
    extended === "none"
      ? null
      : (EXTENDED_MODULES.find((m) => m.key === extended) ?? null);

  const selectExtended = (next: ExtendedSection) => {
    const apply = () => {
      setExtended(next);
      setMoreOpen(false);
      if (next !== "none") files.onClearSelectedFile();
    };
    if (section === "Files" && files.guard.current)
      files.guard.current(apply);
    else apply();
  };

  return (
    <ScrollView
      testID="matter-detail"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={data.resource.state === "loading"}
          onRefresh={() => {
            if (section === "Files" && files.guard.current)
              files.guard.current(data.reload);
            else data.reload();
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

            {extended === "none" ? (
              <View style={{ gap: 10 }}>
                <NativeSegments
                  label="Matter view"
                  value={section}
                  options={["Summary", "Activity", "Files", "Work"].map(
                    (value) => ({
                      value,
                      label: value,
                      testID: `matter-${value.toLowerCase()}`,
                    }),
                  )}
                  onChange={(value) => {
                    const change = () => {
                      setExtended("none");
                      setSection(value);
                      setLimit(50);
                      onSectionChange(value as MatterSection);
                      if (value !== "Files") files.onClearSelectedFile();
                    };
                    if (section === "Files" && files.guard.current)
                      files.guard.current(change);
                    else change();
                  }}
                />
                {parity ? (
                  <ActionChip
                    testID="matter-more-modules"
                    label="More modules (Billing, Notices, Timeline, Statutes, AI)"
                    icon="grid-outline"
                    variant="outline"
                    fullWidth
                    onPress={() => setMoreOpen(true)}
                  />
                ) : null}
              </View>
            ) : (
              <SurfaceCard padding={12}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <ActionChip
                    testID="matter-extended-back"
                    label="Back to matter overview"
                    icon="arrow-back-outline"
                    variant="outline"
                    onPress={() => selectExtended("none")}
                  />
                  <ActionChip
                    label="Modules"
                    icon="chevron-down"
                    variant="secondary"
                    onPress={() => setMoreOpen(true)}
                  />
                </View>
                {activeExtendedMeta ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <ChamberIcon
                      name={activeExtendedMeta.icon}
                      size={16}
                      color={activeExtendedMeta.accent}
                    />
                    <Text
                      style={{
                        color: colors.ink,
                        fontFamily: fonts.sansSemiBold,
                        fontSize: 15,
                        flex: 1,
                      }}
                      numberOfLines={1}
                    >
                      {activeExtendedMeta.label}
                    </Text>
                  </View>
                ) : null}
              </SurfaceCard>
            )}

            {extended !== "none" && parity ? (
              extended === "billing" ? (
                <MatterBillingPanel
                  matterId={matterId}
                  parity={parity}
                  dec22={dec22}
                  canWrite={canWrite}
                />
              ) : extended === "comms" ? (
                <MatterCommsPanel
                  matterId={matterId}
                  parity={parity}
                  canWrite={canWrite}
                />
              ) : extended === "notices" ? (
                <MatterNoticesInline
                  matterId={matterId}
                  parity={parity}
                  capabilities={capabilities}
                  onOpenMatter={(m) => openMatter?.(m)}
                />
              ) : extended === "timeline" ? (
                <MatterTimelinePanel matterId={matterId} parity={parity} />
              ) : extended === "statutes" ? (
                <MatterStatutesPanel
                  matterId={matterId}
                  parity={parity}
                  canWrite={canWrite}
                />
              ) : (
                <MatterStrategyAiPanel
                  matterId={matterId}
                  parity={parity}
                  asyncJobs={asyncJobs}
                  canWrite={canWrite}
                />
              )
            ) : section === "Summary" ? (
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
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      testID="matter-counsel"
                      label="Counsel & spend"
                      onPress={openCounsel}
                      secondary
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      testID="matter-recommendations"
                      label="Saved recommendations"
                      onPress={openRecommendations}
                      secondary
                    />
                  </View>
                </View>
              </>
            ) : section === "Activity" ? (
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
            ) : section === "Files" ? (
              <FilesScreen {...files} />
            ) : (
              <>
                <MatterQuickWork
                  repository={repository}
                  matterId={matterId}
                  canWrite={canWrite}
                  openQuickWork={openQuickWork}
                  openHearingPack={openHearingPack}
                />
                <MatterDrafts
                  repository={repository}
                  parity={parity}
                  canWrite={canWrite && canAddNote(workspace.matter)}
                  matterId={matterId}
                  openDraft={openDraft}
                />
              </>
            )}
            {extended === "none" && ["Summary", "Activity"].includes(section) ? (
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
                if (section === "Files" && files.guard.current)
                  files.guard.current(data.reload);
                else data.reload();
              }}
              secondary
            />

            {parity ? (
              <SheetModal
                visible={moreOpen}
                title="Matter modules"
                subtitle="Jump to any module in this matter cockpit."
                onClose={() => setMoreOpen(false)}
              >
                {EXTENDED_MODULES.map((mod) => (
                  <SurfaceCard
                    key={mod.key}
                    testID={`matter-module-${mod.key}`}
                    accentColor={extended === mod.key ? colors.brand : mod.accent}
                    padding={13}
                    onPress={() => selectExtended(mod.key)}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: radii.md,
                          backgroundColor: colors.surfaceMuted,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <ChamberIcon name={mod.icon} size={18} color={mod.accent} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15,
                          }}
                        >
                          {mod.label}
                        </Text>
                        <Text style={styles.label}>{mod.subtitle}</Text>
                      </View>
                      {extended === mod.key ? (
                        <StatusMarker status="active" label="Open" />
                      ) : (
                        <ChamberIcon name="chevron-forward" size={17} color={colors.muted} />
                      )}
                    </View>
                  </SurfaceCard>
                ))}
                <SurfaceCard
                  accentColor={colors.inkSecondary}
                  padding={13}
                  onPress={() => {
                    setMoreOpen(false);
                    openCounsel();
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <View
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: radii.md,
                        backgroundColor: colors.surfaceMuted,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <ChamberIcon name="person-add-outline" size={18} color={colors.brand} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={{
                          color: colors.ink,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 15,
                        }}
                      >
                        Outside Counsel & Spend
                      </Text>
                      <Text style={styles.label}>
                        Assigned external advocates & fee records
                      </Text>
                    </View>
                    <ChamberIcon name="chevron-forward" size={17} color={colors.muted} />
                  </View>
                </SurfaceCard>
              </SheetModal>
            ) : null}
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
}: {
  repository: Repository;
  matterId: string;
  canWrite: boolean;
  openQuickWork: (matter: Matter, target: QuickTarget) => void;
  openHearingPack: (hearingId: string) => void;
}) {
  const [limit, setLimit] = useState(50);
  const current = useResource(`quick-work:${matterId}`, (signal) =>
    repository.quickWork.load(matterId, signal),
  );
  return (
    <ResourceView resource={current.resource} reload={current.reload}>
      {(snapshot) => {
        const mayWrite = canWrite && canAddNote(snapshot.matter);
        return (
          <View style={{ gap: 12 }}>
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
            ) : (
              <Text style={styles.muted}>
                Work is read-only for this account or Matter lifecycle.
              </Text>
            )}
            {snapshot.tasks.length > limit ||
            snapshot.hearings.length > limit ? (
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
