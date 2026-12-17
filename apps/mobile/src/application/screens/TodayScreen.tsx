import { RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { ResourceView } from "../../components/Content";
import {
  ActionChip,
  CounterStrip,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  type IconName,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import { displayDay } from "../../domain/contracts";
import type { Today, WorkItem } from "../../domain/contracts";
import type { Resource } from "../useResource";

import { WorkRow } from "./WorkRow";

const streamLabels = {
  hearings_next_7d: "Upcoming hearings",
  tasks_due_or_overdue: "Due and overdue tasks",
  drafts_in_review: "Drafts in review",
  deadlines_next_7d: "Upcoming deadlines",
};

const streamIcons: Record<keyof typeof streamLabels, IconName> = {
  hearings_next_7d: "hammer-outline",
  tasks_due_or_overdue: "checkbox-outline",
  drafts_in_review: "document-text-outline",
  deadlines_next_7d: "alarm-outline",
};

export function TodayScreen({
  resource,
  reload,
  openWork,
  search,
  openGlobalSearch,
  openAssistant,
  openResearch,
  openCauseList,
  openIpHub,
}: {
  resource: Resource<Today>;
  reload: () => void;
  openWork: (item: WorkItem) => void;
  search: () => void;
  openGlobalSearch?: () => void;
  openAssistant?: () => void;
  openResearch?: () => void;
  openCauseList?: () => void;
  openIpHub?: () => void;
}) {
  return (
    <ScrollView
      refreshControl={
        <RefreshControl
          refreshing={resource.state === "loading"}
          onRefresh={reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-today"
        eyebrow="Morning Brief"
        title="Today"
        subtitle="Visible work"
        action={
          openGlobalSearch ? (
            <ActionChip
              label="Find"
              icon="search-outline"
              variant="outline"
              onPress={openGlobalSearch}
            />
          ) : undefined
        }
      />

      {openAssistant || openResearch || openCauseList ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
        >
          {openAssistant ? (
            <ActionChip
              testID="today-quick-assistant"
              label="Ask Workspace"
              icon="sparkles-outline"
              variant="primary"
              onPress={openAssistant}
            />
          ) : null}
          {openCauseList ? (
            <ActionChip
              testID="today-quick-cause-list"
              label="Cause List"
              icon="list-outline"
              variant="secondary"
              onPress={openCauseList}
            />
          ) : null}
          {openResearch ? (
            <ActionChip
              testID="today-quick-research"
              label="Legal Research"
              icon="library-outline"
              variant="outline"
              onPress={openResearch}
            />
          ) : null}
        </ScrollView>
      ) : null}

      <NativeButton label="Search matters" onPress={search} secondary />

      <ResourceView resource={resource} reload={reload}>
        {(value) => {
          const byKey = Object.fromEntries(
            value.streams.map((s) => [s.key, s]),
          ) as Record<keyof typeof streamLabels, (typeof value.streams)[number]>;
          return (
            <>
              <Text style={styles.mono}>{displayDay(value.today)}</Text>
              <CounterStrip
                items={[
                  {
                    key: "hearings",
                    label: "Hearings",
                    value: byKey.hearings_next_7d?.items.length ?? 0,
                    tone: "accent",
                  },
                  {
                    key: "tasks",
                    label: "Tasks",
                    value: byKey.tasks_due_or_overdue?.items.length ?? 0,
                    tone: "info",
                  },
                  {
                    key: "drafts",
                    label: "Drafts",
                    value: byKey.drafts_in_review?.items.length ?? 0,
                  },
                  {
                    key: "deadlines",
                    label: "Deadlines",
                    value: byKey.deadlines_next_7d?.items.length ?? 0,
                    tone: "danger",
                  },
                ]}
              />

              {value.streams.map((stream) => (
                <View key={stream.key} style={{ gap: 8 }}>
                  <SectionRule
                    title={streamLabels[stream.key]}
                    count={stream.items.length}
                    icon={streamIcons[stream.key]}
                  />
                  {stream.items.length ? (
                    stream.items.map((item) => (
                      <WorkRow
                        key={item.id}
                        item={item}
                        onPress={() => openWork(item)}
                      />
                    ))
                  ) : (
                    <Text style={styles.muted}>
                      No items returned in this stream.
                    </Text>
                  )}
                  {stream.truncated === true ? (
                    <View style={{ gap: 8 }}>
                      <InlineBanner
                        tone="warning"
                        message={`Showing ${stream.items.length} returned items. More items exist in this stream. This feed has no continuation; open a returned item or search for its matter for full context.`}
                      />
                      <NativeButton
                        label={`Search matters for ${streamLabels[stream.key].toLowerCase()}`}
                        onPress={search}
                        secondary
                      />
                    </View>
                  ) : stream.truncated === null ? (
                    <Text style={styles.label}>
                      Stream completeness was not supplied by the server.
                    </Text>
                  ) : null}
                </View>
              ))}
              {value.ipActions > 0 ? (
                <InlineBanner
                  tone="info"
                  message="IP coverage actions require the web workspace."
                  actionLabel={openIpHub ? "Open IP & Trademarks" : undefined}
                  onAction={openIpHub}
                />
              ) : null}
              <Text style={styles.label}>
                Hearing source freshness is not supplied by this feed. Contract
                obligations and the full assignment queue are not included.
              </Text>
              <NativeButton label="Reload Today" onPress={reload} secondary />
            </>
          );
        }}
      </ResourceView>
    </ScrollView>
  );
}
