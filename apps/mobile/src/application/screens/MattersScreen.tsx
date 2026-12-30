import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FlatList, Keyboard, Modal, Pressable, RefreshControl, Text, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { Empty, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  FilterChipRow,
  FloatingActionButton,
  RegisterHeader,
  SearchBar,
  StatusMarker,
  useDebouncedValue,
  useSafeInsets,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import { displayDay } from "../../domain/contracts";
import type { MatterRef } from "../../domain/contracts";
import {
  advanceCursorHistory,
  continuationCursor,
} from "../../domain/cursor-history";
import { readFailure } from "../../domain/repository";
import type { ReadFailure, Repository } from "../../domain/repository";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useResource } from "../useResource";
import { PortfolioReportSheet } from "./CourtIntelScreens";
import { CreateMatterModal } from "./MatterExtendedTabs";

const MATTER_STATUS_FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "intake", label: "Intake" },
  { value: "on_hold", label: "On hold" },
  { value: "disposed", label: "Disposed" },
] as const;

type MatterVisit = {
  query: string;
  status: string;
  history: readonly (string | null)[];
  firstPage: number;
  version: number;
  active: boolean;
};

export function MattersScreen({
  repository,
  parity,
  dec22,
  canWrite,
  active,
  openMatter,
  openRelatedMatters,
  openCourtCards,
  createTrigger,
  selectedMatterId,
  initialQuery,
  initialQueryRevision,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  canWrite?: boolean;
  active: boolean;
  openMatter: (matter: MatterRef) => void;
  openRelatedMatters?: () => void;
  openCourtCards?: () => void;
  createTrigger?: number;
  selectedMatterId?: string | null;
  initialQuery?: string;
  initialQueryRevision?: number;
}) {
  const safeInsets = useSafeInsets();
  const [input, setInput] = useState(initialQuery ?? "");
  const debouncedInput = useDebouncedValue(input, 250);
  const lastDebounced = useRef(debouncedInput);
  const [createOpen, setCreateOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const lastCreateTrigger = useRef(createTrigger ?? 0);
  const lastQueryRev = useRef(initialQueryRevision ?? 0);
  useEffect(() => {
    if (
      createTrigger &&
      createTrigger !== lastCreateTrigger.current &&
      parity &&
      canWrite
    ) {
      lastCreateTrigger.current = createTrigger;
      setCreateOpen(true);
    }
  }, [createTrigger, parity, canWrite]);

  const [visit, setVisit] = useState<MatterVisit>({
    query: initialQuery?.trim() ?? "",
    status: "all",
    history: [null],
    firstPage: 1,
    version: 0,
    active,
  });
  // React restarts this render when tab visibility changes. A fresh visit
  // prevents the previous authorized result flashing on the way back in.
  if (visit.active !== active)
    setVisit({ ...visit, active, version: visit.version + 1 });
  // A refused Next belongs to the visit it was pressed on; any move clears it.
  const [refused, setRefused] = useState<{
    visit: MatterVisit;
    failure: ReadFailure;
  } | null>(null);
  const committed = useRef<MatterVisit | null>(null);
  useLayoutEffect(() => {
    committed.current = visit;
    return () => {
      committed.current = null;
    };
  }, [visit]);
  const { query, status, history, firstPage } = visit;
  const cursor = history[history.length - 1];
  const pageNumber = firstPage + history.length - 1;
  const page = useResource(
    `matters:${visit.version}`,
    async (signal) => {
      const result =
        status === "all"
          ? await repository.matters(query, cursor, signal)
          : await repository.matters(query, cursor, signal, status);
      if (result.next_cursor !== null)
        continuationCursor(result.next_cursor, "matter continuation");
      return result;
    },
    active && visit.active,
  );
  const move = (
    change: Partial<
      Pick<MatterVisit, "query" | "status" | "history" | "firstPage">
    >,
    dismissKeyboard = false,
  ) => {
    if (!visit.active || committed.current !== visit) return;
    // Consume the displayed visit before any second press can use it.
    committed.current = null;
    setVisit((current) =>
      current === visit
        ? { ...current, ...change, version: current.version + 1 }
        : current,
    );
    if (dismissKeyboard) Keyboard.dismiss();
  };
  useEffect(() => {
    if (
      initialQueryRevision !== undefined &&
      initialQueryRevision !== lastQueryRev.current
    ) {
      lastQueryRev.current = initialQueryRevision;
      const nextQ = (initialQuery ?? "").trim();
      setInput(nextQ);
      lastDebounced.current = nextQ;
      setVisit((current) => ({
        ...current,
        query: nextQ,
        history: [null],
        firstPage: 1,
        version: current.version + 1,
      }));
    }
  }, [initialQuery, initialQueryRevision]);
  useEffect(() => {
    if (!active || !visit.active) return;
    if (debouncedInput !== input) return;
    if (debouncedInput === lastDebounced.current) return;
    lastDebounced.current = debouncedInput;
    const trimmed = debouncedInput.trim();
    if (trimmed === visit.query) return;
    move({ query: trimmed, history: [null], firstPage: 1 }, false);
  }, [debouncedInput, input, active, visit]);
  // A repeated continuation is refused when Next is pressed, so the rows the
  // server authorized for this page stay readable until then.
  const next = (continuation: string) => {
    let advanced: (string | null)[];
    try {
      advanced = advanceCursorHistory(
        history,
        continuation,
        "matter continuation",
      );
    } catch (error) {
      setRefused({ visit, failure: readFailure(error) });
      return;
    }
    move({
      history: advanced,
      firstPage: firstPage + history.length + 1 - advanced.length,
    });
  };
  const search = () =>
    move({ query: input.trim(), history: [null], firstPage: 1 }, true);
  const refusal = refused?.visit === visit ? refused.failure : null;
  const hasPrevious = history.length > 1;
  const readyData =
    page.resource.state === "ready" ? page.resource.data : null;
  const matters = readyData ? readyData.matters : [];
  const activeStatusLabel =
    status === "all"
      ? null
      : (MATTER_STATUS_FILTER_OPTIONS.find((item) => item.value === status)
          ?.label ?? status);

  return (
    <View style={styles.fill}>
      <FlatList
        testID="matters-list"
        data={matters}
        keyExtractor={(matter) => matter.id}
        initialNumToRender={12}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={page.resource.state === "loading"}
            onRefresh={() => move({})}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={[
          styles.content,
          parity && canWrite ? { paddingBottom: 88 } : undefined,
        ]}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <RegisterHeader
              testID="screen-matters"
              title="Matters"
              action={
                parity && canWrite ? (
                  <ActionChip
                    testID="matter-create-open"
                    label="New matter"
                    icon="add"
                    variant="primary"
                    onPress={() => setCreateOpen(true)}
                  />
                ) : undefined
              }
            />

            <SearchBar
              testID="matter-search"
              submitTestID="matter-search-submit"
              clearTestID="matter-search-clear"
              accessibilityLabel="Search matters"
              value={input}
              onChangeText={setInput}
              onSubmit={search}
              showClear={Boolean(query)}
              onClear={() => {
                setInput("");
                move({ query: "", history: [null], firstPage: 1 }, true);
              }}
              maxLength={200}
              spellCheck={false}
              placeholder="Matter, case, filing or CNR"
            />

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <ActionChip
                testID="matters-filter-open"
                label={
                  activeStatusLabel ? `Filters · ${activeStatusLabel}` : "Filters"
                }
                icon="options-outline"
                variant={activeStatusLabel ? "secondary" : "outline"}
                onPress={() => setFilterSheetOpen(true)}
              />
              {openRelatedMatters ? (
                <ActionChip
                  testID="matters-open-related"
                  label="Related search"
                  icon="search-outline"
                  variant="outline"
                  onPress={openRelatedMatters}
                />
              ) : null}
              {openCourtCards ? (
                <ActionChip
                  testID="matters-open-court-cards"
                  label="Court cards"
                  icon="stats-chart-outline"
                  variant="outline"
                  onPress={openCourtCards}
                />
              ) : null}
              {dec22 ? (
                <ActionChip
                  testID="matters-open-report"
                  label="Portfolio report"
                  icon="document-text-outline"
                  variant="outline"
                  onPress={() => setReportOpen(true)}
                />
              ) : null}
            </View>

            {readyData && query ? (
              <Text style={styles.muted}>Results for: {query}</Text>
            ) : null}
          </View>
        }
        renderItem={({ item: matter }) => {
          const isSelected = Boolean(
            selectedMatterId && matter.id === selectedMatterId,
          );
          const secondLine = [
            matter.matter_code,
            matter.court_name ?? matter.client_name,
            matter.next_hearing_on ? displayDay(matter.next_hearing_on) : null,
          ]
            .filter(Boolean)
            .join(" · ");
          const row = (
            <RecordRow
              testID={`matter-row-${matter.id}`}
              title={matter.title}
              subtitle={secondLine}
              accentColor={
                isSelected
                  ? colors.brand
                  : matter.status === "disposed" || matter.status === "closed"
                    ? colors.muted
                    : colors.brand
              }
              badge={<StatusMarker status={matter.status} />}
              onPress={() => openMatter(matter)}
            />
          );
          if (!isSelected) return row;
          return (
            <View
              testID={`matter-row-selected-${matter.id}`}
              accessibilityState={{ selected: true }}
              style={{
                borderWidth: 2,
                borderColor: colors.brand,
                borderRadius: 14,
                backgroundColor: colors.tonal,
              }}
            >
              {row}
            </View>
          );
        }}
        ListEmptyComponent={
          page.resource.state !== "ready" ? (
            <ResourceView resource={page.resource} reload={() => move({})}>
              {() => null}
            </ResourceView>
          ) : (
            <Empty
              icon="briefcase-outline"
              title="No matching matters"
              message="No permitted records matched this search."
            />
          )
        }
        ListFooterComponent={
          <View style={{ gap: 12 }}>
            {readyData ? (
              <>
                <Text style={styles.mono}>
                  Page {pageNumber}. Up to 25 records per page.
                </Text>
                {refusal ? (
                  <Text accessibilityRole="alert" style={styles.muted}>
                    {refusal.title}. {refusal.message}
                  </Text>
                ) : readyData.next_cursor !== null ? (
                  <NativeButton
                    label="Next page"
                    onPress={() => {
                      if (readyData.next_cursor !== null)
                        next(readyData.next_cursor);
                    }}
                  />
                ) : null}
              </>
            ) : null}
            {/* Outside the resource so a failed page can still be left. */}
            {hasPrevious || pageNumber > 1 ? (
              <View style={styles.row}>
                {hasPrevious ? (
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      label="Previous page"
                      onPress={() => move({ history: history.slice(0, -1) })}
                      secondary
                    />
                  </View>
                ) : null}
                {pageNumber > (hasPrevious ? 2 : 1) ? (
                  <View style={{ flex: 1 }}>
                    <NativeButton
                      label="First page"
                      onPress={() => move({ history: [null], firstPage: 1 })}
                      secondary
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        }
      />
      <Modal
        visible={filterSheetOpen}
        transparent
        animationType="slide"
        supportedOrientations={[
          "portrait",
          "portrait-upside-down",
          "landscape",
          "landscape-left",
          "landscape-right",
        ]}
        onRequestClose={() => setFilterSheetOpen(false)}
      >
        <View
          testID="matters-filter-sheet"
          style={{
            flex: 1,
            justifyContent: "flex-end",
            backgroundColor: colors.overlay,
            paddingTop: safeInsets.top,
            paddingLeft: safeInsets.left,
            paddingRight: safeInsets.right,
          }}
        >
          <Pressable
            accessibilityLabel="Close filters"
            style={{ flex: 1 }}
            onPress={() => setFilterSheetOpen(false)}
          />
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              padding: 20,
              paddingBottom: 20 + safeInsets.bottom,
              gap: 14,
              borderTopWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Text style={styles.heading}>Filter matters</Text>
            <Text style={styles.sectionLabel}>Status</Text>
            <FilterChipRow
              value={status}
              onChange={(nextStatus) => {
                move({ status: nextStatus, history: [null], firstPage: 1 });
                setFilterSheetOpen(false);
              }}
              options={[...MATTER_STATUS_FILTER_OPTIONS]}
            />
            <View style={styles.row}>
              {status !== "all" ? (
                <View style={{ flex: 1 }}>
                  <NativeButton
                    label="Reset"
                    secondary
                    onPress={() => {
                      move({ status: "all", history: [null], firstPage: 1 });
                      setFilterSheetOpen(false);
                    }}
                  />
                </View>
              ) : null}
              <View style={{ flex: 1 }}>
                <NativeButton
                  label="Done"
                  onPress={() => setFilterSheetOpen(false)}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
      {parity ? (
        <CreateMatterModal
          visible={createOpen}
          parity={parity}
          dec22={dec22}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            move({ history: [null], firstPage: 1 });
            openMatter(created);
          }}
        />
      ) : null}
      {dec22 ? (
        <PortfolioReportSheet
          visible={reportOpen}
          dec22={dec22}
          initialQuery={query}
          onClose={() => setReportOpen(false)}
        />
      ) : null}
      {parity && canWrite ? (
        <FloatingActionButton
          testID="matter-create-fab"
          label="Open new matter"
          onPress={() => setCreateOpen(true)}
        />
      ) : null}
    </View>
  );
}
