import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { Empty, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  ChamberIcon,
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
import type { Matter, MatterRef } from "../../domain/contracts";
import {
  advanceCursorHistory,
  continuationCursor,
} from "../../domain/cursor-history";
import { readFailure } from "../../domain/repository";
import type { ReadFailure, Repository } from "../../domain/repository";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import type {
  MatterTagRecord,
  MattersBulkLitigantRepository,
} from "../../domain/matters-bulk-litigant";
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

const BULK_STATUS_OPTIONS: ReadonlyArray<{
  value: "intake" | "active" | "on_hold";
  label: string;
}> = [
  { value: "intake", label: "Intake" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
];

const BULK_STATUS_LABELS: Record<string, string> = {
  intake: "Intake",
  active: "Active",
  on_hold: "On hold",
  disposed: "Disposed",
};

const MODAL_ORIENTATIONS: Array<
  | "portrait"
  | "portrait-upside-down"
  | "landscape"
  | "landscape-left"
  | "landscape-right"
> = [
  "portrait",
  "portrait-upside-down",
  "landscape",
  "landscape-left",
  "landscape-right",
];

function extractErrorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    const rawStatus = (error as unknown as Record<string, unknown>).status;
    const status = typeof rawStatus === "number" ? rawStatus : null;
    if (
      status !== null &&
      [400, 403, 404, 409, 422, 429, 503].includes(status)
    ) {
      return error.message.trim();
    }
  }
  return readFailure(error).message || fallback;
}

function lifecycleReasonError(raw: string): string | null {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length < 10) {
    return "Enter a reason of at least 10 characters and 2 words.";
  }
  const words = normalized.match(/[A-Za-z0-9\u0900-\u097F]+/g) ?? [];
  if (words.length < 2) {
    return "Reason must include at least two words.";
  }
  return null;
}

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
  bulkRepo,
  canWrite,
  capabilities,
  active,
  openMatter,
  openRelatedMatters,
  openCourtCards,
  openBulkImport,
  openBulkUpdate,
  openLitigantLookup,
  createTrigger,
  selectedMatterId,
  initialQuery,
  initialQueryRevision,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  bulkRepo?: MattersBulkLitigantRepository;
  canWrite?: boolean;
  capabilities?: readonly string[];
  active: boolean;
  openMatter: (matter: MatterRef) => void;
  openRelatedMatters?: () => void;
  openCourtCards?: () => void;
  openBulkImport?: () => void;
  openBulkUpdate?: () => void;
  openLitigantLookup?: () => void;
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

  // MOB-014 inline multi-select & bulk action state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<{
    tone: "success" | "danger";
    message: string;
  } | null>(null);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [lifecycleModalOpen, setLifecycleModalOpen] = useState(false);
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [tagsLoading, setTagsLoading] = useState(false);
  const [tagsError, setTagsError] = useState<string | null>(null);
  const [availableTags, setAvailableTags] = useState<MatterTagRecord[]>([]);

  const canEditMatters = capabilities
    ? capabilities.includes("matters:edit") || capabilities.includes("matters:write")
    : Boolean(canWrite);
  const canBulkImportMatters = capabilities
    ? capabilities.includes("matters:bulk_import") || capabilities.includes("matters:write")
    : Boolean(canWrite);
  const canArchiveMatters = capabilities
    ? capabilities.includes("matters:archive") || capabilities.includes("matters:write")
    : Boolean(canWrite);
  const canMultiSelect = Boolean((parity || bulkRepo) && (canEditMatters || canArchiveMatters));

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
  const isDisposedScope = status === "disposed";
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

  const selectedMatters: Matter[] = matters.filter((m) =>
    selectedIds.includes(m.id),
  );

  const toggleSelectMatter = (matterId: string) => {
    setSelectedIds((prev) =>
      prev.includes(matterId)
        ? prev.filter((id) => id !== matterId)
        : [...prev, matterId],
    );
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };

  const switchPortfolioScope = (nextScope: "active" | "disposed") => {
    setSelectedIds([]);
    setBulkNotice(null);
    if (nextScope === "disposed") {
      if (status !== "disposed") {
        move({ status: "disposed", history: [null], firstPage: 1 });
      }
    } else if (status === "disposed") {
      move({ status: "all", history: [null], firstPage: 1 });
    }
  };

  const handleBulkStatusChange = async (
    nextStatus: "intake" | "active" | "on_hold",
  ) => {
    if (!parity || bulkBusy || selectedMatters.length === 0) return;
    setBulkBusy(true);
    setStatusModalOpen(false);
    setBulkNotice(null);
    let updated = 0;
    const errors: string[] = [];
    for (const matter of selectedMatters) {
      try {
        await parity.updateMatter(matter.id, {
          expected_updated_at: matter.updated_at,
          status: nextStatus,
        });
        updated += 1;
      } catch (err) {
        errors.push(
          `${matter.matter_code}: ${extractErrorText(err, "could not update status")}`,
        );
      }
    }
    setBulkBusy(false);
    const label = BULK_STATUS_LABELS[nextStatus] ?? nextStatus;
    if (updated > 0 && errors.length === 0) {
      setSelectedIds([]);
      setBulkNotice({
        tone: "success",
        message:
          updated === 1
            ? `Updated 1 matter to ${label}.`
            : `Updated ${updated} matters to ${label}.`,
      });
    } else if (updated > 0) {
      setBulkNotice({
        tone: "danger",
        message: `Updated ${updated} matter(s); ${errors.length} failed (${errors[0]}).`,
      });
    } else {
      setBulkNotice({
        tone: "danger",
        message: errors[0] ?? "Could not update selected matters.",
      });
    }
    move({});
  };

  const handleBulkLifecycleSubmit = async () => {
    if (!bulkRepo || bulkBusy || selectedMatters.length === 0) return;
    const reasonErr = lifecycleReasonError(lifecycleReason);
    if (reasonErr) {
      setLifecycleError(reasonErr);
      return;
    }
    const targetStatus: "disposed" | "intake" = isDisposedScope
      ? "intake"
      : "disposed";
    setBulkBusy(true);
    setLifecycleError(null);
    setBulkNotice(null);
    let changed = 0;
    const errors: string[] = [];
    for (const matter of selectedMatters) {
      const fromStatus = (
        matter.status === "closed" ? "disposed" : matter.status
      ) as "intake" | "active" | "on_hold" | "disposed";
      try {
        await bulkRepo.transitionMatterLifecycleStatus(matter.id, {
          to_status: targetStatus,
          expected_from_status: fromStatus,
          expected_updated_at: matter.updated_at,
          reason: lifecycleReason.trim().replace(/\s+/g, " "),
        });
        changed += 1;
      } catch (err) {
        errors.push(
          `${matter.matter_code}: ${extractErrorText(err, "could not update lifecycle")}`,
        );
      }
    }
    setBulkBusy(false);
    const verb = targetStatus === "disposed" ? "Disposed" : "Reopened";
    if (changed > 0 && errors.length === 0) {
      setSelectedIds([]);
      setLifecycleModalOpen(false);
      setLifecycleReason("");
      setBulkNotice({
        tone: "success",
        message: `${verb} ${changed} matter${changed === 1 ? "" : "s"}.`,
      });
    } else if (changed > 0) {
      setLifecycleModalOpen(false);
      setLifecycleReason("");
      setBulkNotice({
        tone: "danger",
        message: `${verb} ${changed} matter(s); ${errors.length} failed (${errors[0]}).`,
      });
    } else {
      setLifecycleError(errors[0] ?? "Could not change lifecycle status.");
    }
    if (changed > 0) {
      move({});
    }
  };

  const openTagAssignModal = async () => {
    if (!bulkRepo) return;
    setTagModalOpen(true);
    setTagsError(null);
    setTagsLoading(true);
    try {
      const loaded = await bulkRepo.listMatterTags();
      setAvailableTags(loaded);
    } catch (err) {
      setTagsError(extractErrorText(err, "Could not load workspace tags."));
    } finally {
      setTagsLoading(false);
    }
  };

  const handleBulkTagAssign = async (tag: MatterTagRecord) => {
    if (!bulkRepo || bulkBusy || selectedIds.length === 0) return;
    setBulkBusy(true);
    setTagsError(null);
    setBulkNotice(null);
    try {
      const res = await bulkRepo.bulkAssignMatterTag(selectedIds, tag.id);
      setTagModalOpen(false);
      setSelectedIds([]);
      setBulkNotice({
        tone: "success",
        message: `Assigned "${tag.name}" to ${res.assigned_count} matter${res.assigned_count === 1 ? "" : "s"}${res.skipped_count > 0 ? ` (${res.skipped_count} already tagged)` : ""}.`,
      });
      move({});
    } catch (err) {
      setTagsError(extractErrorText(err, "Could not assign tag to selected matters."));
    } finally {
      setBulkBusy(false);
    }
  };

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
          parity && canWrite ? { paddingBottom: selectMode ? 148 : 88 } : undefined,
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

            {canMultiSelect || openBulkImport || openBulkUpdate || openLitigantLookup ? (
              <View
                testID="matters-scope-row"
                style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
              >
                <ActionChip
                  testID="matters-scope-active"
                  label="Active portfolio"
                  variant={!isDisposedScope ? "selected" : "outline"}
                  onPress={() => switchPortfolioScope("active")}
                />
                <ActionChip
                  testID="matters-scope-disposed"
                  label="Disposed"
                  variant={isDisposedScope ? "selected" : "outline"}
                  onPress={() => switchPortfolioScope("disposed")}
                />
                {canMultiSelect ? (
                  <ActionChip
                    testID="matters-select-toggle"
                    label={selectMode ? "Done selecting" : "Select"}
                    icon={selectMode ? "checkmark-done-outline" : "checkbox-outline"}
                    variant={selectMode ? "selected" : "outline"}
                    onPress={() => {
                      if (selectMode) exitSelectMode();
                      else {
                        setBulkNotice(null);
                        setSelectMode(true);
                      }
                    }}
                  />
                ) : null}
              </View>
            ) : null}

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
              {openBulkImport && canBulkImportMatters ? (
                <ActionChip
                  testID="matters-open-bulk-import"
                  label="Bulk create"
                  icon="cloud-upload-outline"
                  variant="outline"
                  onPress={openBulkImport}
                />
              ) : null}
              {openBulkUpdate && canEditMatters ? (
                <ActionChip
                  testID="matters-open-bulk-update"
                  label="Bulk update"
                  icon="create-outline"
                  variant="outline"
                  onPress={openBulkUpdate}
                />
              ) : null}
              {openLitigantLookup ? (
                <ActionChip
                  testID="matters-open-litigant-lookup"
                  label="Litigant lookup"
                  icon="business-outline"
                  variant="outline"
                  onPress={openLitigantLookup}
                />
              ) : null}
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

            {selectMode ? (
              <View
                testID="matters-select-bar"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                  padding: 10,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: colors.line,
                  backgroundColor: colors.tonal,
                }}
              >
                <Text style={styles.body}>
                  {selectedIds.length} of {matters.length} selected
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <ActionChip
                    testID="matters-select-all"
                    label="Select all"
                    variant="outline"
                    disabled={matters.length === 0}
                    onPress={() => setSelectedIds(matters.map((m) => m.id))}
                  />
                  <ActionChip
                    testID="matters-select-clear"
                    label="Clear"
                    variant="outline"
                    disabled={selectedIds.length === 0}
                    onPress={() => setSelectedIds([])}
                  />
                </View>
              </View>
            ) : null}

            {bulkNotice ? (
              <View
                testID="matters-bulk-feedback"
                style={{
                  padding: 10,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor:
                    bulkNotice.tone === "success" ? colors.success : colors.danger,
                  backgroundColor: colors.surface,
                }}
              >
                <Text
                  accessibilityRole="alert"
                  style={[
                    styles.body,
                    {
                      color:
                        bulkNotice.tone === "success"
                          ? colors.success
                          : colors.danger,
                    },
                  ]}
                >
                  {bulkNotice.message}
                </Text>
              </View>
            ) : null}

            {readyData && query ? (
              <Text style={styles.muted}>Results for: {query}</Text>
            ) : null}
          </View>
        }
        renderItem={({ item: matter }) => {
          const isChecked = selectMode && selectedIds.includes(matter.id);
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
                isSelected || isChecked
                  ? colors.brand
                  : matter.status === "disposed" || matter.status === "closed"
                    ? colors.muted
                    : colors.brand
              }
              badge={<StatusMarker status={matter.status} />}
              onPress={() =>
                selectMode ? toggleSelectMatter(matter.id) : openMatter(matter)
              }
            />
          );
          if (selectMode) {
            return (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  borderRadius: 14,
                  borderWidth: isChecked ? 2 : 1,
                  borderColor: isChecked ? colors.brand : colors.line,
                  backgroundColor: isChecked ? colors.tonal : colors.surface,
                  paddingLeft: 8,
                }}
              >
                <Pressable
                  testID={`matter-select-checkbox-${matter.id}`}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`Select ${matter.title}`}
                  accessibilityState={{ checked: isChecked }}
                  onPress={() => toggleSelectMatter(matter.id)}
                  style={{
                    minWidth: 36,
                    minHeight: 44,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <ChamberIcon
                    name={isChecked ? "checkbox" : "square-outline"}
                    size={22}
                    color={isChecked ? colors.brand : colors.muted}
                  />
                </Pressable>
                <View style={{ flex: 1 }}>{row}</View>
              </View>
            );
          }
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

      {selectMode && selectedIds.length > 0 ? (
        <View
          testID="matters-bulk-action-bar"
          style={{
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderTopColor: colors.line,
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: 10 + safeInsets.bottom,
            gap: 8,
          }}
        >
          <Text style={styles.sectionLabel}>
            Bulk actions · {selectedIds.length} selected
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {!isDisposedScope && parity && canEditMatters ? (
              <ActionChip
                testID="matters-bulk-status-btn"
                label={bulkBusy ? "Updating..." : "Change Status"}
                icon="swap-horizontal-outline"
                variant="primary"
                disabled={bulkBusy}
                onPress={() => setStatusModalOpen(true)}
              />
            ) : null}
            {bulkRepo && canArchiveMatters ? (
              <ActionChip
                testID="matters-bulk-lifecycle-btn"
                label={isDisposedScope ? "Reopen" : "Dispose"}
                icon={isDisposedScope ? "refresh-outline" : "archive-outline"}
                variant="secondary"
                disabled={bulkBusy}
                onPress={() => {
                  setLifecycleReason("");
                  setLifecycleError(null);
                  setLifecycleModalOpen(true);
                }}
              />
            ) : null}
            {bulkRepo && canEditMatters ? (
              <ActionChip
                testID="matters-bulk-tag-btn"
                label="Assign Tag"
                icon="pricetag-outline"
                variant="outline"
                disabled={bulkBusy}
                onPress={() => void openTagAssignModal()}
              />
            ) : null}
            {openBulkUpdate && canEditMatters ? (
              <ActionChip
                testID="matters-bulk-sheet-btn"
                label="Update via Sheet"
                icon="grid-outline"
                variant="outline"
                disabled={bulkBusy}
                onPress={openBulkUpdate}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Filter Sheet Modal */}
      <Modal
        visible={filterSheetOpen}
        transparent
        animationType="slide"
        supportedOrientations={MODAL_ORIENTATIONS}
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
                setSelectedIds([]);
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
                      setSelectedIds([]);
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

      {/* Bulk Change Status Modal */}
      <Modal
        visible={statusModalOpen}
        transparent
        animationType="slide"
        supportedOrientations={MODAL_ORIENTATIONS}
        onRequestClose={() => {
          if (!bulkBusy) setStatusModalOpen(false);
        }}
      >
        <View
          testID="matters-bulk-status-modal"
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
            accessibilityLabel="Close status sheet"
            style={{ flex: 1 }}
            onPress={() => {
              if (!bulkBusy) setStatusModalOpen(false);
            }}
          />
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              padding: 20,
              paddingBottom: 20 + safeInsets.bottom,
              gap: 12,
              borderTopWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Text style={styles.heading}>
              Change status ({selectedMatters.length} matter
              {selectedMatters.length === 1 ? "" : "s"})
            </Text>
            <Text style={styles.muted}>
              Updates each selected matter sequentially with optimistic concurrency checks.
            </Text>
            <View style={{ gap: 8 }}>
              {BULK_STATUS_OPTIONS.map((opt) => (
                <NativeButton
                  key={opt.value}
                  testID={`matters-bulk-status-option-${opt.value}`}
                  label={opt.label}
                  secondary={opt.value !== "active"}
                  disabled={bulkBusy}
                  onPress={() => void handleBulkStatusChange(opt.value)}
                />
              ))}
              <NativeButton
                label="Cancel"
                secondary
                disabled={bulkBusy}
                onPress={() => setStatusModalOpen(false)}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Bulk Dispose / Reopen Lifecycle Modal */}
      <Modal
        visible={lifecycleModalOpen}
        transparent
        animationType="slide"
        supportedOrientations={MODAL_ORIENTATIONS}
        onRequestClose={() => {
          if (!bulkBusy) setLifecycleModalOpen(false);
        }}
      >
        <View
          testID="matters-bulk-lifecycle-modal"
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
            accessibilityLabel="Close lifecycle sheet"
            style={{ flex: 1 }}
            onPress={() => {
              if (!bulkBusy) setLifecycleModalOpen(false);
            }}
          />
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              padding: 20,
              paddingBottom: 20 + safeInsets.bottom,
              gap: 12,
              borderTopWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Text style={styles.heading}>
              {isDisposedScope
                ? `Reopen ${selectedMatters.length} matter${selectedMatters.length === 1 ? "" : "s"}`
                : `Dispose ${selectedMatters.length} matter${selectedMatters.length === 1 ? "" : "s"}`}
            </Text>
            <Text style={styles.muted}>
              {isDisposedScope
                ? "Selected matters will reopen in Intake status with this reason recorded in each matter's audit trail."
                : "Selected matters will move to Disposed status with this reason recorded in each matter's audit trail."}
            </Text>
            <Text style={styles.sectionLabel}>Reason (required, min 10 chars & 2 words)</Text>
            <TextInput
              testID="matters-bulk-lifecycle-reason"
              accessibilityLabel="Lifecycle transition reason"
              value={lifecycleReason}
              onChangeText={(val) => {
                setLifecycleReason(val);
                if (lifecycleError) setLifecycleError(null);
              }}
              multiline
              placeholder={
                isDisposedScope
                  ? "e.g., Appeal admitted by High Court division bench"
                  : "e.g., Final settlement decree recorded and satisfied"
              }
              placeholderTextColor={colors.muted}
              style={{
                minHeight: 80,
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: 10,
                padding: 10,
                color: colors.ink,
                backgroundColor: colors.paper,
              }}
            />
            {lifecycleError ? (
              <Text
                testID="matters-bulk-lifecycle-error"
                accessibilityRole="alert"
                style={[styles.body, { color: colors.danger }]}
              >
                {lifecycleError}
              </Text>
            ) : null}
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <NativeButton
                  label="Cancel"
                  secondary
                  disabled={bulkBusy}
                  onPress={() => setLifecycleModalOpen(false)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <NativeButton
                  testID="matters-bulk-lifecycle-confirm"
                  label={
                    bulkBusy
                      ? "Saving..."
                      : isDisposedScope
                        ? "Confirm Reopen"
                        : "Confirm Dispose"
                  }
                  disabled={bulkBusy}
                  onPress={() => void handleBulkLifecycleSubmit()}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>

      {/* Bulk Assign Tag Modal */}
      <Modal
        visible={tagModalOpen}
        transparent
        animationType="slide"
        supportedOrientations={MODAL_ORIENTATIONS}
        onRequestClose={() => {
          if (!bulkBusy) setTagModalOpen(false);
        }}
      >
        <View
          testID="matters-bulk-tag-modal"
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
            accessibilityLabel="Close tag sheet"
            style={{ flex: 1 }}
            onPress={() => {
              if (!bulkBusy) setTagModalOpen(false);
            }}
          />
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              padding: 20,
              paddingBottom: 20 + safeInsets.bottom,
              gap: 12,
              maxHeight: "70%",
              borderTopWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Text style={styles.heading}>
              Assign tag ({selectedIds.length} selected)
            </Text>
            {tagsError ? (
              <Text accessibilityRole="alert" style={[styles.body, { color: colors.danger }]}>
                {tagsError}
              </Text>
            ) : null}
            {tagsLoading ? (
              <Text style={styles.muted}>Loading workspace tags…</Text>
            ) : availableTags.length === 0 ? (
              <Text style={styles.muted}>No workspace tags available yet.</Text>
            ) : (
              <ScrollView style={{ maxHeight: 280 }}>
                <View style={{ gap: 8 }}>
                  {availableTags.map((tag) => (
                    <Pressable
                      key={tag.id}
                      testID={`matters-bulk-tag-option-${tag.id}`}
                      accessibilityRole="button"
                      disabled={bulkBusy}
                      onPress={() => void handleBulkTagAssign(tag)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 12,
                        paddingVertical: 11,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: colors.line,
                        backgroundColor: colors.paper,
                      }}
                    >
                      <Text style={styles.body}>{tag.name}</Text>
                      <ChamberIcon name="pricetag-outline" size={16} color={colors.brand} />
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
            )}
            <NativeButton
              label="Close"
              secondary
              disabled={bulkBusy}
              onPress={() => setTagModalOpen(false)}
            />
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
      {parity && canWrite && !selectMode ? (
        <FloatingActionButton
          testID="matter-create-fab"
          label="Open new matter"
          onPress={() => setCreateOpen(true)}
        />
      ) : null}
    </View>
  );
}
