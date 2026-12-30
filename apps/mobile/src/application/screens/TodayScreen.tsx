import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { ResourceView } from "../../components/Content";
import {
  ActionChip,
  CounterStrip,
  HeroSpotlightCard,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatMoneyMinor,
  formatShortDate,
  type IconName,
} from "../../components/BoundRegister";
import { colors, fonts, styles } from "../../components/theme";
import { displayDay } from "../../domain/contracts";
import type { MatterRef, Today, WorkItem } from "../../domain/contracts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import { SHARED_PAGE_NAMES } from "../../domain/shared-wording";
import type { Resource } from "../useResource";

import { TodayActiveAlertsBanner } from "./CourtIntelScreens";
import { WorkRow } from "./WorkRow";

const streamLabels = {
  hearings_next_7d: "Upcoming hearings",
  deadlines_next_7d: "Upcoming deadlines",
  tasks_due_or_overdue: "Due and overdue tasks",
  drafts_in_review: "Drafts in review",
};

const STREAM_DISPLAY_ORDER: (keyof typeof streamLabels)[] = [
  "hearings_next_7d",
  "deadlines_next_7d",
  "tasks_due_or_overdue",
  "drafts_in_review",
];

const streamIcons: Record<keyof typeof streamLabels, IconName> = {
  hearings_next_7d: "hammer-outline",
  deadlines_next_7d: "alarm-outline",
  tasks_due_or_overdue: "checkbox-outline",
  drafts_in_review: "document-text-outline",
};

const TODAY_SECTION_VISIBLE_LIMIT = 3;
const TODAY_SECTION_MAX_HEIGHT = 336;

function BoundedSectionList({
  count,
  testID,
  children,
}: {
  count: number;
  testID?: string;
  children: ReactNode;
}) {
  if (count <= TODAY_SECTION_VISIBLE_LIMIT) {
    return (
      <View testID={testID} style={{ gap: 8 }}>
        {children}
      </View>
    );
  }
  return (
    <ScrollView
      testID={testID}
      nestedScrollEnabled
      showsVerticalScrollIndicator
      persistentScrollbar
      style={{ maxHeight: TODAY_SECTION_MAX_HEIGHT }}
      contentContainerStyle={{ gap: 8 }}
    >
      {children}
    </ScrollView>
  );
}

export function TodayScreen({
  resource,
  reload,
  openWork,
  search,
  dec22,
  openAssistant,
  openResearch,
  openCauseList,
  openActiveAlerts,
  openRelatedMatters,
  openIpHub,
  openCalendar,
  openWorkTab,
  openMatter,
  openIpDocket,
  openActionHref,
}: {
  resource: Resource<Today>;
  reload: () => void;
  openWork: (item: WorkItem) => void;
  search: () => void;
  dec22?: Dec22ParityRepository;
  openGlobalSearch?: () => void;
  openAssistant?: () => void;
  openResearch?: () => void;
  openCauseList?: () => void;
  openActiveAlerts?: () => void;
  openRelatedMatters?: () => void;
  openIpHub?: () => void;
  openCalendar?: () => void;
  openWorkTab?: () => void;
  openMatter?: (matter: MatterRef) => void;
  openIpDocket?: (docketId: string) => void;
  openActionHref?: (href: string) => boolean;
}) {
  const [alertsReloadNonce, setAlertsReloadNonce] = useState(0);
  const handleReload = () => {
    setAlertsReloadNonce((n) => n + 1);
    reload();
  };
  return (
    <ScrollView
      nestedScrollEnabled
      refreshControl={
        <RefreshControl
          refreshing={
            resource.state === "loading" ||
            (resource.state === "ready" && Boolean(resource.refreshing))
          }
          onRefresh={handleReload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-today"
        title={SHARED_PAGE_NAMES.today}
        subtitle="Visible work"
      />

      {openAssistant ||
      openResearch ||
      openCauseList ||
      openActiveAlerts ||
      openRelatedMatters ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
        >
          {openAssistant ? (
            <ActionChip
              testID="today-quick-assistant"
              label="Ask"
              icon="chatbubbles-outline"
              variant="primary"
              onPress={openAssistant}
            />
          ) : null}
          {openCauseList ? (
            <ActionChip
              testID="today-quick-cause-list"
              label={SHARED_PAGE_NAMES.causeList}
              icon="list-outline"
              variant="secondary"
              onPress={openCauseList}
            />
          ) : null}
          {openActiveAlerts ? (
            <ActionChip
              testID="today-quick-active-alerts"
              label="Alerts"
              icon="notifications-outline"
              variant="outline"
              onPress={openActiveAlerts}
            />
          ) : null}
          {openRelatedMatters ? (
            <ActionChip
              testID="today-quick-related-matters"
              label="Related search"
              icon="search-outline"
              variant="outline"
              onPress={openRelatedMatters}
            />
          ) : null}
          {openResearch ? (
            <ActionChip
              testID="today-quick-research"
              label={SHARED_PAGE_NAMES.research}
              icon="library-outline"
              variant="outline"
              onPress={openResearch}
            />
          ) : null}
        </ScrollView>
      ) : null}

      {dec22 && openActiveAlerts ? (
        <TodayActiveAlertsBanner
          dec22={dec22}
          reloadNonce={alertsReloadNonce}
          onOpenAlerts={openActiveAlerts}
          onOpenMatter={(m) => openMatter?.(m)}
          onOpenHref={openActionHref}
        />
      ) : null}

      <ResourceView resource={resource} reload={handleReload}>
        {(value) => {
          const byKey = Object.fromEntries(
            value.streams.map((s) => [s.key, s]),
          ) as Record<keyof typeof streamLabels, (typeof value.streams)[number]>;
          const hearings = byKey.hearings_next_7d;
          const deadlines = byKey.deadlines_next_7d;
          const tasks = byKey.tasks_due_or_overdue;
          const drafts = byKey.drafts_in_review;
          const nextHearing = hearings?.items[0] ?? null;

          const countDisplay = (stream: (typeof value.streams)[number] | undefined) => {
            if (!stream) return 0;
            return stream.truncated === true
              ? `${stream.items.length}+`
              : stream.items.length;
          };

          const orderedStreams = STREAM_DISPLAY_ORDER.map((key) => byKey[key]).filter(
            (stream): stream is (typeof value.streams)[number] => Boolean(stream),
          );

          return (
            <>
              <Text style={styles.mono}>{displayDay(value.today)}</Text>

              {nextHearing ? (
                <HeroSpotlightCard
                  testID="today-next-hearing-hero"
                  eyebrow="Next upcoming hearing"
                  title={nextHearing.matter.title}
                  subtitle={nextHearing.title}
                  meta={[
                    nextHearing.due_on ? displayDay(nextHearing.due_on) : null,
                    nextHearing.detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  badgeLabel={nextHearing.matter.matter_code}
                  ctaLabel="Open matter brief"
                  onPress={() => openWork(nextHearing)}
                />
              ) : null}

              <CounterStrip
                scrollable
                items={[
                  {
                    key: "hearings",
                    label: SHARED_PAGE_NAMES.hearings,
                    value: countDisplay(hearings),
                    tone: "accent",
                    onPress: openCalendar,
                  },
                  {
                    key: "deadlines",
                    label: "Deadlines",
                    value: countDisplay(deadlines),
                    tone: "danger",
                    onPress: openCalendar,
                  },
                  {
                    key: "tasks",
                    label: SHARED_PAGE_NAMES.tasks,
                    value: countDisplay(tasks),
                    tone: "info",
                    onPress: openWorkTab,
                  },
                  {
                    key: "drafts",
                    label: "Drafts",
                    value: countDisplay(drafts),
                    onPress: openWorkTab,
                  },
                ]}
              />

              {orderedStreams.map((stream) => (
                <View key={stream.key} style={{ gap: 8 }}>
                  <SectionRule
                    title={streamLabels[stream.key]}
                    count={stream.items.length}
                    icon={streamIcons[stream.key]}
                  />
                  {stream.items.length ? (
                    <BoundedSectionList
                      count={stream.items.length}
                      testID={`today-section-list-${stream.key}`}
                    >
                      {stream.items.map((item) => (
                        <WorkRow
                          key={item.id}
                          item={item}
                          onPress={() => openWork(item)}
                        />
                      ))}
                    </BoundedSectionList>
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

              {value.overdueInvoices.length > 0 ? (
                <View style={{ gap: 8 }}>
                  <SectionRule
                    title="Overdue invoices"
                    count={value.overdueInvoices.length}
                    icon="receipt-outline"
                  />
                  <BoundedSectionList
                    count={value.overdueInvoices.length}
                    testID="today-section-list-overdue-invoices"
                  >
                    {value.overdueInvoices.map((inv) => (
                      <SurfaceCard
                        key={inv.id}
                        accentColor={colors.danger}
                        onPress={
                          openMatter ? () => openMatter(inv.matter) : undefined
                        }
                      >
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            gap: 8,
                            alignItems: "center",
                            flexWrap: "wrap",
                          }}
                        >
                          <Text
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
                            {inv.invoice_number || inv.matter.matter_code}
                          </Text>
                          <StatusMarker
                            status="overdue"
                            label={`${inv.days_overdue}d overdue`}
                          />
                        </View>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15,
                          }}
                        >
                          {inv.matter.title}
                        </Text>
                        <Text style={styles.mono}>
                          {[
                            formatMoneyMinor(inv.total_amount_minor, inv.currency),
                            `Due ${formatShortDate(inv.due_on)}`,
                          ].join(" · ")}
                        </Text>
                      </SurfaceCard>
                    ))}
                  </BoundedSectionList>
                </View>
              ) : null}

              {value.ipCoverageActions.length > 0 ? (
                <View style={{ gap: 8 }}>
                  <SectionRule
                    title="IP coverage actions"
                    count={value.ipCoverageActions.length}
                    icon="ribbon-outline"
                    action={
                      openIpHub ? (
                        <ActionChip
                          label="Open IP Hub"
                          variant="ghost"
                          onPress={openIpHub}
                        />
                      ) : undefined
                    }
                  />
                  <BoundedSectionList
                    count={value.ipCoverageActions.length}
                    testID="today-section-list-ip-coverage-actions"
                  >
                    {value.ipCoverageActions.map((act, idx) => (
                      <SurfaceCard
                        key={`${act.coverage_id || act.docket_id}-${idx}`}
                        accentColor={act.critical ? colors.danger : colors.warning}
                        onPress={
                          act.docket_id && openIpDocket
                            ? () => openIpDocket(act.docket_id)
                            : openIpHub
                        }
                      >
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            gap: 8,
                            alignItems: "center",
                            flexWrap: "wrap",
                          }}
                        >
                          <Text
                            style={{
                              color: colors.ink,
                              fontFamily: fonts.sansSemiBold,
                              fontSize: 15,
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            {act.docket_title}
                          </Text>
                          <StatusMarker
                            status={act.critical ? "critical" : "warning"}
                            label={formatEnumLabel(act.kind)}
                          />
                        </View>
                        <Text style={styles.muted}>
                          {[
                            act.deadline_title,
                            act.due_on ? `Due ${formatShortDate(act.due_on)}` : null,
                            act.reason,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </SurfaceCard>
                    ))}
                  </BoundedSectionList>
                </View>
              ) : null}

              <Text style={styles.label}>
                Hearing source freshness is not supplied by this feed. Contract
                obligations and the full assignment queue are not included.
              </Text>
            </>
          );
        }}
      </ResourceView>
    </ScrollView>
  );
}
