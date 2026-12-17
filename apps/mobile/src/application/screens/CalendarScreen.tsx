import { useMemo, useState } from "react";
import {
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  NativeButton,
  NativeProgress,
  NativeSegments,
} from "../../components/NativeControls";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { Empty, RecordRow } from "../../components/Content";
import {
  ActionChip,
  FilterChipRow,
  RegisterHeader,
  StatusMarker,
  SurfaceCard,
  eventKindColor,
  formatEnumLabel,
} from "../../components/BoundRegister";
import { colors, fonts, styles } from "../../components/theme";
import { StableTextInput } from "../../components/StableTextInput";
import { dateOnly, displayDay, localDay } from "../../domain/contracts";
import { adjacentCalendarDay } from "../../domain/calendar-date";
import type { MatterRef } from "../../domain/contracts";
import type { Repository } from "../../domain/repository";
import type { SourceRef } from "../../domain/source-records";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useResource } from "../useResource";

export type CalendarScreenProps = {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  active: boolean;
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

export function CalendarScreen({
  repository,
  parity,
  active,
  openMatter,
  openSource,
  openCauseList,
  openCaseTracking,
  openNotices,
}: CalendarScreenProps) {
  const [day, setDay] = useState(localDay()),
    [input, setInput] = useState(day),
    [error, setError] = useState<string | null>(null),
    [kind, setKind] = useState("all"),
    [viewMode, setViewMode] = useState<"week" | "month">("week"),
    [showJumpTools, setShowJumpTools] = useState(false),
    [limit, setLimit] = useState(50);

  const todayIso = localDay();
  const weekDays = useMemo(() => weekDaysAround(day), [day]);
  const monthInfo = useMemo(() => monthGridCells(day), [day]);
  const rangeFrom = viewMode === "month" ? monthInfo.rangeFrom : weekDays[0];
  const rangeTo = viewMode === "month" ? monthInfo.rangeTo : weekDays[6];

  const agenda = useResource(
    `agenda:${day}`,
    (signal) => repository.agenda(day, signal),
    active,
  );

  const rangeDots = useResource(
    `cal-range:${rangeFrom}:${rangeTo}`,
    (signal) =>
      parity
        ? parity.calendarRange(rangeFrom, rangeTo, signal)
        : Promise.resolve([]),
    active && Boolean(parity),
  );

  const dotsByDay = useMemo(() => {
    const map = new Map<string, string[]>();
    if (rangeDots.resource.state !== "ready") return map;
    for (const ev of rangeDots.resource.data) {
      const col = eventKindColor(ev.display_type || ev.kind);
      const list = map.get(ev.occurs_on) ?? [];
      if (!list.includes(col) && list.length < 3) {
        list.push(col);
        map.set(ev.occurs_on, list);
      }
    }
    return map;
  }, [rangeDots.resource]);

  const select = (next: string) => {
    dateOnly(next);
    setDay(next);
    setInput(next);
    setLimit(50);
    setError(null);
  };
  const previousDay = adjacentCalendarDay(day, -1);
  const nextDay = adjacentCalendarDay(day, 1);
  const previousWeek = adjacentCalendarDay(day, -7);
  const nextWeek = adjacentCalendarDay(day, 7);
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
          refreshing={agenda.resource.state === "loading"}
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
        eyebrow={monthInfo.monthLabel}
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
          label="Week"
          icon="calendar-outline"
          variant={viewMode === "week" ? "selected" : "outline"}
          onPress={() => setViewMode("week")}
        />
        <ActionChip
          label="Month"
          icon="grid-outline"
          variant={viewMode === "month" ? "selected" : "outline"}
          onPress={() => setViewMode("month")}
        />
        {openCauseList ? (
          <ActionChip
            label="Cause List"
            icon="list-outline"
            variant="secondary"
            onPress={() => openCauseList(day)}
          />
        ) : null}
        {openCaseTracking ? (
          <ActionChip
            label="Case Tracking"
            icon="pulse-outline"
            variant="outline"
            onPress={openCaseTracking}
          />
        ) : null}
        <ActionChip
          label={showJumpTools ? "Hide date tools" : "Date tools"}
          icon="options-outline"
          variant="ghost"
          onPress={() => setShowJumpTools((v) => !v)}
        />
      </ScrollView>

      {/* Interactive Week Strip or Month Grid */}
      <SurfaceCard padding={10}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable
            testID="previous-week"
            accessibilityRole="button"
            accessibilityLabel="Previous week"
            disabled={!active || !previousWeek}
            onPress={() => previousWeek && select(previousWeek)}
            style={{ minWidth: 40, minHeight: 38, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="play-back-outline" size={16} color={colors.brand} />
          </Pressable>
          <Pressable
            testID="previous-day"
            accessibilityRole="button"
            accessibilityLabel="Previous day"
            disabled={!active || !previousDay}
            onPress={() => previousDay && select(previousDay)}
            style={{ minWidth: 40, minHeight: 38, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="chevron-back" size={20} color={colors.brand} />
          </Pressable>
          <Text
            testID="calendar-selected-day"
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={{
              flex: 1,
              textAlign: "center",
              color: colors.ink,
              fontSize: 15,
              fontWeight: "700",
            }}
          >
            {displayDay(day)}
          </Text>
          <Pressable
            testID="next-day"
            accessibilityRole="button"
            accessibilityLabel="Next day"
            disabled={!active || !nextDay}
            onPress={() => nextDay && select(nextDay)}
            style={{ minWidth: 40, minHeight: 38, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="chevron-forward" size={20} color={colors.brand} />
          </Pressable>
          <Pressable
            testID="next-week"
            accessibilityRole="button"
            accessibilityLabel="Next week"
            disabled={!active || !nextWeek}
            onPress={() => nextWeek && select(nextWeek)}
            style={{ minWidth: 40, minHeight: 38, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="play-forward-outline" size={16} color={colors.brand} />
          </Pressable>
        </View>

        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 4 }}>
          {WEEKDAYS.map((w) => (
            <Text
              key={w}
              style={{
                flex: 1,
                textAlign: "center",
                fontSize: 11,
                fontWeight: "700",
                color: colors.muted,
              }}
            >
              {w}
            </Text>
          ))}
        </View>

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
                  accessibilityState={{ selected }}
                  onPress={() => select(iso)}
                  style={{
                    flex: 1,
                    alignItems: "center",
                    paddingVertical: 7,
                    borderRadius: 5,
                    backgroundColor: selected
                      ? colors.ink
                      : isToday
                        ? colors.tonal
                        : "transparent",
                    gap: 4,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: fonts.mono,
                      fontSize: 14,
                      fontWeight: "700",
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
                          borderRadius: 1,
                          backgroundColor: selected ? colors.surface : c,
                        }}
                      />
                    ))}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={{ gap: 2 }}>
            {Array.from({ length: monthInfo.cells.length / 7 }, (_, rowIdx) => (
              <View key={rowIdx} style={{ flexDirection: "row" }}>
                {monthInfo.cells.slice(rowIdx * 7, rowIdx * 7 + 7).map((iso, colIdx) => {
                  if (!iso) return <View key={colIdx} style={{ flex: 1, height: 42 }} />;
                  const selected = iso === day;
                  const isToday = iso === todayIso;
                  const num = Number(iso.slice(8, 10));
                  const dots = dotsByDay.get(iso) ?? [];
                  return (
                    <Pressable
                      key={iso}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => select(iso)}
                      style={{
                        flex: 1,
                        height: 42,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: 5,
                        backgroundColor: selected
                          ? colors.ink
                          : isToday
                            ? colors.tonal
                            : "transparent",
                        gap: 3,
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: fonts.mono,
                          fontSize: 13,
                          fontWeight: selected || isToday ? "700" : "500",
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
                              borderRadius: 1,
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
        )}
      </SurfaceCard>

      <NativeSegments
        label="Event type"
        value={kind}
        options={[
          { value: "all", label: "All" },
          { value: "hearing", label: "Hearings" },
          { value: "task_date", label: "Tasks" },
          { value: "due", label: "Deadlines" },
        ]}
        onChange={(value) => {
          setKind(value);
          setLimit(50);
        }}
      />

      {agenda.resource.state === "loading" ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
          <NativeProgress />
          <Text style={styles.muted}>Loading agenda</Text>
        </View>
      ) : agenda.resource.state === "error" ? (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert" style={styles.heading}>
            {agenda.resource.error.title}
          </Text>
          <Text style={styles.body}>{agenda.resource.error.message}</Text>
        </View>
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
                  return (
                    <RecordRow
                      key={event.id}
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

      {/* Date jump tools stay cleanly tucked below events (and keep all stable testIDs) */}
      <SurfaceCard padding={12}>
        <Text style={styles.sectionLabel}>Jump to date</Text>
        <NativeDatePicker
          value={day}
          onChange={select}
          disabled={!active}
          onInvalidDate={() =>
            setError(
              "The selected date could not be read. Enter a valid date as YYYY-MM-DD.",
            )
          }
        />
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
        {showJumpTools ? (
          <Text style={styles.label}>
            Enter an ISO date (YYYY-MM-DD) or tap any day in the calendar above.
          </Text>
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
        onPress={agenda.reload}
        disabled={!active || agenda.resource.state === "loading"}
        secondary
      />
    </ScrollView>
  );
}
