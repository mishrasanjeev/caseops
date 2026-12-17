import { useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton, NativeSegments } from "../../components/NativeControls";
import { Empty, Fact, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  FilterChipRow,
  RegisterHeader,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  eventKindColor,
  formatEnumLabel,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import { canAddNote, displayDay } from "../../domain/contracts";
import type { Matter, MatterRef } from "../../domain/contracts";
import { quickEditable } from "../../domain/quick-work";
import type { QuickTarget } from "../../domain/quick-work";
import type { Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useResource } from "../useResource";

import type { MatterSection } from "../types";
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

export function MatterScreen({
  repository,
  parity,
  matterId,
  initialSection,
  canWrite,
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
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  matterId: string;
  initialSection: MatterSection;
  canWrite: boolean;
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
}) {
  const [section, setSection] = useState<string>(initialSection),
    [extended, setExtended] = useState<ExtendedSection>("none"),
    [limit, setLimit] = useState(50);
  const data = useResource(`workspace:${matterId}`, (signal) =>
    repository.workspace(matterId, signal),
  );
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
              eyebrow={workspace.matter.matter_code}
              title={workspace.matter.title}
              action={
                openAssistantForMatter ? (
                  <ActionChip
                    label="Ask AI"
                    icon="sparkles-outline"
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
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text testID="matter-code" style={styles.mono}>
                {workspace.matter.matter_code}
              </Text>
              <StatusMarker status={workspace.matter.status} />
            </View>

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
              <FilterChipRow<ExtendedSection>
                accessibilityLabel="More matter modules"
                value={extended}
                onChange={(next) => {
                  const apply = () => {
                    setExtended(next === extended ? "none" : next);
                    if (next !== "none") files.onClearSelectedFile();
                  };
                  if (section === "Files" && files.guard.current)
                    files.guard.current(apply);
                  else apply();
                }}
                options={[
                  { value: "billing", label: "Billing & Time" },
                  { value: "comms", label: "Comms" },
                  { value: "notices", label: "Notices" },
                  { value: "timeline", label: "Timeline" },
                  { value: "statutes", label: "Statutes" },
                  { value: "strategy", label: "Strategy & AI" },
                ]}
              />
            ) : null}

            {extended !== "none" && parity ? (
              extended === "billing" ? (
                <MatterBillingPanel matterId={matterId} parity={parity} />
              ) : extended === "comms" ? (
                <MatterCommsPanel matterId={matterId} parity={parity} />
              ) : extended === "notices" ? (
                <MatterNoticesInline
                  matterId={matterId}
                  parity={parity}
                  onOpenMatter={(m) => openMatter?.(m)}
                />
              ) : extended === "timeline" ? (
                <MatterTimelinePanel matterId={matterId} parity={parity} />
              ) : extended === "statutes" ? (
                <MatterStatutesPanel matterId={matterId} parity={parity} />
              ) : (
                <MatterStrategyAiPanel matterId={matterId} parity={parity} />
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
                    style={[styles.divider, { gap: 4, paddingVertical: 10 }]}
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
                            style={[styles.body, {
                              backgroundColor: colors.tonal,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 4,
                            }]}
                          >
                            {tag.name}
                          </Text>
                        ))}
                      </View>
                    )}
                  </View>
                </SurfaceCard>

                <SurfaceCard accentColor={colors.accent}>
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
                        : workspace.matter.next_hearing_source || "Unknown"
                    }
                  />
                  <Text style={styles.label}>Source freshness unknown</Text>
                  <Fact label="Court" value={workspace.matter.court_name} />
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
  matterId,
  openDraft,
}: {
  repository: Repository;
  matterId: string;
  openDraft: (id: string) => void;
}) {
  const drafts = useResource(`matter-drafts:${matterId}`, (signal) =>
    repository.drafts(matterId, signal),
  );
  return (
    <View style={{ gap: 12 }}>
      <SectionRule
        title="Drafts"
        count={drafts.resource.state === "ready" ? drafts.resource.data.length : undefined}
        icon="document-text-outline"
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
    </View>
  );
}
