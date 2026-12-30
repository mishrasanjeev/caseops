import { useMemo, useState } from "react";
import Constants from "expo-constants";
import {
  Keyboard,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import {
  NativeButton,
  NativeSegments,
} from "../../components/NativeControls";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import {
  Empty,
  OfflineSnapshotBanner,
  RecordRow,
} from "../../components/Content";
import {
  ActionChip,
  ChamberIcon,
  InlineBanner,
  RegisterHeader,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  eventKindColor,
  formatEnumLabel,
  useToast,
} from "../../components/BoundRegister";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import { StableTextInput } from "../../components/StableTextInput";
import { dateOnly, displayDay, localDay } from "../../domain/contracts";
import { adjacentCalendarDay } from "../../domain/calendar-date";
import type { MatterRef } from "../../domain/contracts";
import type { Repository } from "../../domain/repository";
import { safeHttpsUrl } from "../../domain/safe-url";
import type { SourceRef } from "../../domain/source-records";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { createCourtroomResourceCache } from "../../storage/courtroom-cache";
import { useResource } from "../useResource";

export type CalendarScreenProps = {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  active: boolean;
  cacheScope?: string;
  openMatter: (matter: MatterRef) => void;
  openSource?: (source: SourceRef) => void;
  openCauseList?: (date: string) => void;
  openCaseTracking?: () => void;
  openNotices?: () => void;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function parseUtcDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIsoDay(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftMonth(day: string, deltaMonths: number): string | null {
  try {
    const dt = parseUtcDate(day);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + deltaMonths;
    const d = dt.getUTCDate();
    const lastOfTarget = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const clamped = new Date(Date.UTC(y, m, Math.min(d, lastOfTarget)));
    return dateOnly(toIsoDay(clamped));
  } catch {
    return null;
  }
}

function weekDaysAround(day: string): string[] {
  const dt = parseUtcDate(day);
  const dow = (dt.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const monday = new Date(dt.getTime() - dow * 86400000);
  return Array.from({ length: 7 }, (_, i) =>
    toIsoDay(new Date(monday.getTime() + i * 86400000)),
  );
}

function monthGridCells(day: string): {
  monthLabel: string;
  rangeFrom: string;
  rangeTo: string;
  cells: (string | null)[];
} {
  const dt = parseUtcDate(day);
  const year = dt.getUTCFullYear();
  const month = dt.getUTCMonth();
  const first = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(year, month + 1, 0));
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= last.getUTCDate(); d++) {
    cells.push(toIsoDay(new Date(Date.UTC(year, month, d))));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  let monthLabel = `${year}-${String(month + 1).padStart(2, "0")}`;
  try {
    monthLabel = new Intl.DateTimeFormat("en-IN", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(first);
  } catch {}
  return {
    monthLabel,
    rangeFrom: toIsoDay(first),
    rangeTo: toIsoDay(last),
    cells,
  };
}

function validateArray<T>(raw: unknown): T[] {
  if (!Array.isArray(raw)) {
    throw new Error("Invalid cached calendar list");
  }
  return raw as T[];
}

export function CalendarScreen({
  repository,
  parity,
  active,
  cacheScope,
  openMatter,
  openSource,
  openCauseList,
  openCaseTracking,
  openNotices,
}: CalendarScreenProps) {
  const toast = useToast();
  const isAutomatedTest = Boolean(Constants.expoConfig?.extra?.automatedTest);
  const [day, setDay] = useState(localDay()),
    [input, setInput] = useState(day),
    [error, setError] = useState<string | null>(null),
    [kind, setKind] = useState("all"),
    [viewMode, setViewMode] = useState<"agenda" | "week" | "month">("agenda"),
    [limit, setLimit] = useState(50),
    [showTypedDate, setShowTypedDate] = useState(isAutomatedTest);

  const todayIso = localDay();
  const weekDays = useMemo(() => weekDaysAround(day), [day]);
  const monthInfo = useMemo(() => monthGridCells(day), [day]);
  const rangeFrom = viewMode === "month" ? monthInfo.rangeFrom : weekDays[0];
  const rangeTo = viewMode === "month" ? monthInfo.rangeTo : weekDays[6];

  const agendaCache = useMemo(
    () =>
      cacheScope
        ? createCourtroomResourceCache<Awaited<ReturnType<Repository["agenda"]>>>(
            cacheScope,
            `agenda:${day}`,
            { validate: validateArray },
          )
        : null,
    [cacheScope, day],
  );

  const agenda = useResource(
    cacheScope ? `${cacheScope}:agenda:${day}` : `agenda:${day}`,
    (signal) => repository.agenda(day, signal),
    active,
    agendaCache ? { cache: agendaCache } : undefined,
  );

  const rangeDotsCache = useMemo(
    () =>
      cacheScope
        ? createCourtroomResourceCache<
            Awaited<ReturnType<WorkspaceParityRepository["calendarRange"]>>
          >(cacheScope, `cal-range:${rangeFrom}:${rangeTo}`, {
            validate: validateArray,
          })
        : null,
    [cacheScope, rangeFrom, rangeTo],
  );

  const rangeDots = useResource(
    cacheScope
      ? `${cacheScope}:cal-range:${rangeFrom}:${rangeTo}`
      : `cal-range:${rangeFrom}:${rangeTo}`,
    (signal) =>
      parity
        ? parity.calendarRange(rangeFrom, rangeTo, signal)
        : Promise.resolve([]),
    active && Boolean(parity) && viewMode !== "agenda",
    rangeDotsCache ? { cache: rangeDotsCache } : undefined,
  );

  const { dotsByDay, countByDay } = useMemo(() => {
    const dots = new Map<string, string[]>();
    const counts = new Map<string, number>();
    if (rangeDots.resource.state !== "ready") return { dotsByDay: dots, countByDay: counts };
    for (const ev of rangeDots.resource.data) {
      counts.set(ev.occurs_on, (counts.get(ev.occurs_on) ?? 0) + 1);
      const col = eventKindColor(ev.display_type || ev.kind);
      const list = dots.get(ev.occurs_on) ?? [];
      if (!list.includes(col) && list.length < 3) {
        list.push(col);
        dots.set(ev.occurs_on, list);
      }
    }
    return { dotsByDay: dots, countByDay: counts };
  }, [rangeDots.resource]);

  const cellAccessibilityLabel = (iso: string, selected: boolean): string => {
    const count =
      countByDay.get(iso) ??
      (selected && agenda.resource.state === "ready" ? agenda.resource.data.length : 0);
    const countLabel = count === 0 ? "no items" : count === 1 ? "1 item" : `${count} items`;
    return selected ? `${iso}, ${countLabel}, selected` : `${iso}, ${countLabel}`;
  };

  const select = (next: string) => {
    dateOnly(next);
    setDay(next);
    setInput(next);
    setLimit(50);
    setError(null);
  };
  const previousDay = adjacentCalendarDay(day, -1);
  const nextDay = adjacentCalendarDay(day, 1);
  const previousJump =
    viewMode === "month" ? shiftMonth(day, -1) : adjacentCalendarDay(day, -7);
  const nextJump =
    viewMode === "month" ? shiftMonth(day, 1) : adjacentCalendarDay(day, 7);
  const goToDate = () => {
    Keyboard.dismiss();
    try {
      select(dateOnly(input));
    } catch {
      setError("Enter a valid date as YYYY-MM-DD.");
    }
  };

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            agenda.resource.state === "loading" ||
            (agenda.resource.state === "ready" &&
              Boolean(agenda.resource.refreshing))
          }
          onRefresh={() => {
            agenda.reload();
            rangeDots.reload();
          }}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-calendar"
        title="Calendar"
        action={
          <ActionChip
            label="Today"
            variant={day === todayIso ? "selected" : "outline"}
            onPress={() => select(todayIso)}
          />
        }
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
      >
        <ActionChip
          testID="calendar-view-agenda"
          label="Agenda"
          icon="list-outline"
          variant={viewMode === "agenda" ? "selected" : "outline"}
          onPress={() => setViewMode("agenda")}
        />
        <ActionChip
          testID="calendar-view-week"
          label="Week"
          icon="calendar-outline"
          variant={viewMode === "week" ? "selected" : "outline"}
          onPress={() => setViewMode("week")}
        />
        <ActionChip
          testID="calendar-view-month"
          label="Month"
          icon="grid-outline"
          variant={viewMode === "month" ? "selected" : "outline"}
          onPress={() => setViewMode("month")}
        />
        {openCauseList ? (
          <ActionChip
            label="Cause list"
            icon="document-text-outline"
            variant="secondary"
            onPress={() => openCauseList(day)}
          />
        ) : null}
        {openCaseTracking ? (
          <ActionChip
            label="Case tracking"
            icon="pulse-outline"
            variant="outline"
            onPress={openCaseTracking}
          />
        ) : null}
      </ScrollView>

      {/* Single date navigation bar, with Week strip or Month grid only when chosen */}
      <SurfaceCard padding={12}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable
            testID="previous-week"
            accessibilityRole="button"
            accessibilityLabel={viewMode === "month" ? "Previous month" : "Previous week"}
            disabled={!active || !previousJump}
            onPress={() => previousJump && select(previousJump)}
            style={({ pressed }) => ({
              minWidth: target,
              minHeight: target,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radii.md,
              backgroundColor: pressed ? colors.surfaceMuted : "transparent",
            })}
          >
            <ChamberIcon name="play-back-outline" size={18} color={colors.brand} />
          </Pressable>
          <Pressable
            testID="previous-day"
            accessibilityRole="button"
            accessibilityLabel="Previous day"
            disabled={!active || !previousDay}
            onPress={() => previousDay && select(previousDay)}
            style={({ pressed }) => ({
              minWidth: target,
              minHeight: target,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radii.md,
              backgroundColor: pressed ? colors.surfaceMuted : "transparent",
            })}
          >
            <ChamberIcon name="chevron-back" size={20} color={colors.brand} />
          </Pressable>
          <Text
            testID="calendar-selected-day"
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            style={{
              flex: 1,
              textAlign: "center",
              color: colors.ink,
              fontFamily: fonts.sansSemiBold,
              fontSize: 14.5,
            }}
          >
            {viewMode === "month" ? monthInfo.monthLabel : displayDay(day)}
          </Text>
          <Pressable
            testID="next-day"
            accessibilityRole="button"
            accessibilityLabel="Next day"
            disabled={!active || !nextDay}
            onPress={() => nextDay && select(nextDay)}
            style={({ pressed }) => ({
              minWidth: target,
              minHeight: target,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radii.md,
              backgroundColor: pressed ? colors.surfaceMuted : "transparent",
            })}
          >
            <ChamberIcon name="chevron-forward" size={20} color={colors.brand} />
          </Pressable>
          <Pressable
            testID="next-week"
            accessibilityRole="button"
            accessibilityLabel={viewMode === "month" ? "Next month" : "Next week"}
            disabled={!active || !nextJump}
            onPress={() => nextJump && select(nextJump)}
            style={({ pressed }) => ({
              minWidth: target,
              minHeight: target,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radii.md,
              backgroundColor: pressed ? colors.surfaceMuted : "transparent",
            })}
          >
            <ChamberIcon name="play-forward-outline" size={18} color={colors.brand} />
          </Pressable>
        </View>

        {viewMode !== "agenda" ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 4 }}>
            {WEEKDAYS.map((w) => (
              <Text
                key={w}
                style={{
                  flex: 1,
                  textAlign: "center",
                  fontFamily: fonts.sansSemiBold,
                  fontSize: 12,
                  color: colors.muted,
                }}
              >
                {w}
              </Text>
            ))}
          </View>
        ) : null}

        {viewMode === "week" ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            {weekDays.map((iso) => {
              const selected = iso === day;
              const isToday = iso === todayIso;
              const num = Number(iso.slice(8, 10));
              const dots = dotsByDay.get(iso) ?? [];
              return (
                <Pressable
                  key={iso}
                  accessibilityRole="button"
                  accessibilityLabel={cellAccessibilityLabel(iso, selected)}
                  accessibilityState={{ selected }}
                  onPress={() => select(iso)}
                  style={{
                    flex: 1,
                    minHeight: 46,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingVertical: 6,
                    borderRadius: radii.md,
                    backgroundColor: selected
                      ? colors.brand
                      : isToday
                        ? colors.tonal
                        : "transparent",
                    gap: 4,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: fonts.sansBold,
                      fontSize: 14,
                      fontVariant: ["tabular-nums"],
                      color: selected
                        ? colors.surface
                        : isToday
                          ? colors.brand
                          : colors.ink,
                    }}
                  >
                    {num}
                  </Text>
                  <View style={{ flexDirection: "row", gap: 3, height: 6, alignItems: "center" }}>
                    {dots.map((c, idx) => (
                      <View
                        key={idx}
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: 3,
                          backgroundColor: selected ? colors.surface : c,
                        }}
                      />
                    ))}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : viewMode === "month" ? (
          <View style={{ gap: 2 }}>
            {Array.from({ length: monthInfo.cells.length / 7 }, (_, rowIdx) => (
              <View key={rowIdx} style={{ flexDirection: "row" }}>
                {monthInfo.cells.slice(rowIdx * 7, rowIdx * 7 + 7).map((iso, colIdx) => {
                  if (!iso) return <View key={colIdx} style={{ flex: 1, height: 44 }} />;
                  const selected = iso === day;
                  const isToday = iso === todayIso;
                  const num = Number(iso.slice(8, 10));
                  const dots = dotsByDay.get(iso) ?? [];
                  return (
                    <Pressable
                      key={iso}
                      accessibilityRole="button"
                      accessibilityLabel={cellAccessibilityLabel(iso, selected)}
                      accessibilityState={{ selected }}
                      onPress={() => select(iso)}
                      style={{
                        flex: 1,
                        height: 44,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: radii.md,
                        backgroundColor: selected
                          ? colors.brand
                          : isToday
                            ? colors.tonal
                            : "transparent",
                        gap: 3,
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: selected || isToday ? fonts.sansBold : fonts.sans,
                          fontSize: 13,
                          fontVariant: ["tabular-nums"],
                          color: selected
                            ? colors.surface
                            : isToday
                              ? colors.brand
                              : colors.ink,
                        }}
                      >
                        {num}
                      </Text>
                      <View style={{ flexDirection: "row", gap: 2, height: 5 }}>
                        {dots.map((c, idx) => (
                          <View
                            key={idx}
                            style={{
                              width: 4.5,
                              height: 4.5,
                              borderRadius: 2.5,
                              backgroundColor: selected ? colors.surface : c,
                            }}
                          />
                        ))}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}
      </SurfaceCard>

      <NativeSegments
        label="Show"
        value={kind}
        options={[
          { value: "all", label: "All" },
          { value: "hearing", label: "Hearings" },
          { value: "due", label: "Deadlines" },
          { value: "task_date", label: "Tasks" },
        ]}
        onChange={(value) => {
          setKind(value);
          setLimit(50);
        }}
      />

      {agenda.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : agenda.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          title={agenda.resource.error.title}
          message={agenda.resource.error.message}
          actionLabel="Retry"
          onAction={() => {
            agenda.reload();
            rangeDots.reload();
          }}
        />
      ) : (
        (() => {
          const events = agenda.resource.data;
          const matching = events.filter(
            (event) =>
              kind === "all" ||
              event.kind === kind ||
              (kind === "due" &&
                !["hearing", "task_date", "task"].includes(event.kind)) ||
              (kind === "task_date" && event.kind === "task"),
          );
          return (
            <>
              {agenda.resource.stale ? (
                <OfflineSnapshotBanner
                  syncedAt={agenda.resource.syncedAt}
                  reload={() => {
                    agenda.reload();
                    rangeDots.reload();
                  }}
                />
              ) : null}
              {matching.length ? (
                matching.slice(0, limit).map((event) => {
                  const standaloneNotice =
                    event.source_type === "company_notice" ||
                    event.matter.id.startsWith("notice:");
                  const timeLabel =
                    event.time_status === "exact"
                      ? [
                          event.hearing_time,
                          event.timezone || "Timezone not supplied",
                        ]
                          .filter(Boolean)
                          .join(" ")
                      : event.session_label
                        ? event.session_label
                        : event.kind === "hearing" || event.time_status !== null
                          ? "Time TBA"
                          : null;
                  const safeVc = safeHttpsUrl(event.meeting_url);
                  return (
                    <View key={event.id} style={{ gap: 6 }}>
                      <RecordRow
                        testID={`event-${event.id}`}
                        title={event.title}
                        subtitle={`${event.matter.matter_code} · ${event.matter.title}`}
                        accentColor={eventKindColor(event.kind)}
                        badge={
                          <StatusMarker
                            status={event.kind}
                            label={formatEnumLabel(event.kind)}
                          />
                        }
                        meta={[
                          displayDay(event.occurs_on),
                          timeLabel,
                          event.court_label,
                          event.hearing_mode && event.hearing_mode !== "unknown"
                            ? formatEnumLabel(event.hearing_mode)
                            : null,
                          event.detail,
                          event.ip_docket_id
                            ? openSource
                              ? "IP docket"
                              : "IP docket: open in web workspace"
                            : standaloneNotice
                              ? openNotices
                                ? "Notices register"
                                : "Notice register: open in web workspace"
                              : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        onPress={
                          event.ip_docket_id && openSource
                            ? () =>
                                openSource({
                                  kind: "ip_docket",
                                  id: event.ip_docket_id!,
                                })
                            : standaloneNotice && openNotices
                              ? openNotices
                              : !event.ip_docket_id &&
                                  !standaloneNotice &&
                                  event.matter.id
                                ? () => openMatter(event.matter)
                                : undefined
                        }
                      />
                      {safeVc ? (
                        <ActionChip
                          testID={`calendar-vc-join-${event.id}`}
                          label={
                            event.hearing_mode === "hybrid"
                              ? "Join hybrid hearing"
                              : "Join virtual hearing"
                          }
                          icon="videocam-outline"
                          variant="primary"
                          onPress={() => {
                            void Linking.openURL(safeVc).catch(() => {
                              toast.show(
                                "Could not open the virtual hearing link on this device.",
                                "error",
                              );
                            });
                          }}
                        />
                      ) : null}
                    </View>
                  );
                })
              ) : (
                <Empty
                  icon="calendar-outline"
                  title="No events scheduled"
                  message="There are no permitted events for this date and filter in the calendar feed."
                />
              )}
              {matching.length > limit ? (
                <NativeButton
                  label={`Show next ${Math.min(50, matching.length - limit)} events`}
                  onPress={() => setLimit((value) => value + 50)}
                  secondary
                />
              ) : null}
              <Text style={styles.label}>
                Date-only legal dates remain on their recorded day.
              </Text>
            </>
          );
        })()
      )}

      {/* Date jump tools tucked cleanly below events (preserves stable testIDs) */}
      <SurfaceCard padding={12}>
        <Text style={styles.sectionLabel}>Jump to date</Text>
        <NativeDatePicker
          value={day}
          onChange={select}
          label="Pick agenda date"
          confirmLabel="Open date"
          disabled={!active}
          onInvalidDate={() =>
            setError(
              "The selected date could not be read. Enter a valid date as YYYY-MM-DD.",
            )
          }
        />
        <ActionChip
          testID="calendar-type-date-toggle"
          label={showTypedDate ? "Hide typed date" : "Type date"}
          icon="create-outline"
          variant="ghost"
          disabled={!active}
          onPress={() => setShowTypedDate((v) => !v)}
        />
        {showTypedDate || isAutomatedTest ? (
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <StableTextInput
                testID="calendar-date-input"
                accessibilityLabel="Agenda date, YYYY-MM-DD"
                value={input}
                onChangeText={setInput}
                maxLength={10}
                style={styles.field}
                autoCapitalize="none"
                autoCorrect={false}
                editable={active}
                returnKeyType="go"
                onSubmitEditing={goToDate}
              />
            </View>
            <ActionChip
              testID="calendar-go-date"
              label="Go to date"
              variant="secondary"
              disabled={!active}
              onPress={goToDate}
            />
          </View>
        ) : null}
        {error ? (
          <Text
            accessibilityRole="alert"
            style={[styles.body, { color: colors.danger }]}
          >
            {error}
          </Text>
        ) : null}
      </SurfaceCard>

      <NativeButton
        testID="reload"
        label="Reload agenda"
        onPress={() => {
          agenda.reload();
          rangeDots.reload();
        }}
        disabled={!active || agenda.resource.state === "loading"}
        secondary
      />
    </ScrollView>
  );
}
