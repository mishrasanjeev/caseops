import React, { useEffect, useMemo, useState } from "react";
import type { MutableRefObject } from "react";
import { Linking, RefreshControl, ScrollView, Share, Text, View } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import {
  ActionChip,
  FocusedInput,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useToast,
} from "../../components/BoundRegister";
import { Empty, OfflineSnapshotBanner } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, fonts, styles } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import { adjacentCalendarDay } from "../../domain/calendar-date";
import { displayDay, localDay } from "../../domain/contracts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity";
import { mutationFailureMessage, readFailure } from "../../domain/repository";
import { safeHttpsUrl } from "../../domain/safe-url";
import type { RequestBytes } from "../../viewer/contracts";
import type {
  CauseListRow,
  TrackedCaseBookmark,
  TrackedCaseUpdate,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { createCourtroomResourceCache } from "../../storage/courtroom-cache";
import { useResource } from "../useResource";
import {
  BulkOrderImportPanel,
  OfficialCauseListSheet,
} from "./CourtIntelScreens";

function validateCauseListRows(raw: unknown): CauseListRow[] {
  if (!Array.isArray(raw)) {
    throw new Error("Invalid cached cause list");
  }
  return raw as CauseListRow[];
}

export function CauseListScreen({
  parity,
  dec22,
  asyncJobs,
  canWrite = true,
  initialDate,
  cacheScope,
  onOpenMatter,
}: {
  parity: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  canWrite?: boolean;
  initialDate?: string;
  cacheScope?: string;
  onOpenMatter?: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const toast = useToast();
  const [date, setDate] = useState(initialDate ?? localDay());
  const [courtQuery, setCourtQuery] = useState("");
  const [appliedCourt, setAppliedCourt] = useState("");
  const [resolvingRow, setResolvingRow] = useState<string | null>(null);
  const [officialOpen, setOfficialOpen] = useState(false);
  const [noteRow, setNoteRow] = useState<CauseListRow | null>(null);
  const [noteText, setNoteText] = useState("");
  const [noteCourtNo, setNoteCourtNo] = useState("");
  const [noteItemNo, setNoteItemNo] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteErr, setNoteErr] = useState<string | null>(null);

  const previewCache = useMemo(
    () =>
      cacheScope
        ? createCourtroomResourceCache<CauseListRow[]>(
            cacheScope,
            `cause-list:${date}:${appliedCourt}`,
            { validate: validateCauseListRows },
          )
        : null,
    [cacheScope, date, appliedCourt],
  );

  const preview = useResource(
    cacheScope
      ? `${cacheScope}:cause-list:${date}:${appliedCourt}`
      : `cause-list:${date}:${appliedCourt}`,
    (signal) => parity.causeListPreview(date, appliedCourt || undefined, signal),
    true,
    previewCache ? { cache: previewCache } : undefined,
  );

  const prev = adjacentCalendarDay(date, -1);
  const next = adjacentCalendarDay(date, 1);

  const handleOpenRow = async (row: CauseListRow) => {
    if (!onOpenMatter) return;
    if (row.matter_id) {
      onOpenMatter({
        id: row.matter_id,
        matter_code: row.file_number,
        title: row.case_title || row.case_number || "Listed matter",
      });
      return;
    }
    const code = row.file_number.trim();
    if (!code) return;
    setResolvingRow(code);
    try {
      const search = await parity.globalSearch(code);
      const exact =
        search.matters.find(
          (m) => m.matter_code.toLowerCase() === code.toLowerCase(),
        ) ?? search.matters[0];
      if (exact) {
        onOpenMatter(exact);
      } else {
        toast.show(`No accessible matter matched "${code}".`, "info");
      }
    } catch (err) {
      toast.show(readFailure(err).message, "danger");
    } finally {
      setResolvingRow(null);
    }
  };

  const saveRowNote = async (clear = false) => {
    if (
      !dec22 ||
      !noteRow?.source_ref ||
      (noteRow.source !== "hearings" && noteRow.source !== "cause_list_entries")
    ) {
      return;
    }
    setSavingNote(true);
    setNoteErr(null);
    try {
      await dec22.saveCauseListRowNote({
        source: noteRow.source,
        source_ref: noteRow.source_ref,
        hearing_notes: clear ? null : noteText.trim() || null,
        clear_hearing_notes: clear,
        court_number: noteCourtNo.trim() || null,
        item_number: noteItemNo.trim() || null,
      });
      setNoteRow(null);
      toast.show(clear ? "Row note cleared." : "Cause list row updated.", "success");
      preview.reload();
    } catch (err) {
      setNoteErr(mutationFailureMessage(err));
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={
            preview.resource.state === "loading" ||
            (preview.resource.state === "ready" &&
              Boolean(preview.resource.refreshing))
          }
          onRefresh={preview.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-cause-list"
        title="Cause list"
        subtitle={displayDay(date)}
        action={
          <View style={{ flexDirection: "row", gap: 6 }}>
            {dec22 ? (
              <ActionChip
                testID="cause-list-official-btn"
                label="Official List"
                icon="cloud-download-outline"
                variant="secondary"
                onPress={() => setOfficialOpen(true)}
              />
            ) : null}
            <ActionChip
              label="Today"
              variant="outline"
              onPress={() => setDate(localDay())}
            />
          </View>
        }
      />

      <View style={styles.row}>
        <ActionChip
          label="Prev day"
          icon="chevron-back"
          variant="outline"
          disabled={!prev}
          onPress={() => prev && setDate(prev)}
        />
        <ActionChip
          label="Next day"
          icon="chevron-forward"
          variant="outline"
          disabled={!next}
          onPress={() => next && setDate(next)}
        />
        <View style={{ flex: 1, minWidth: 140 }}>
          <NativeDatePicker
            value={date}
            onChange={setDate}
            label="Cause list date"
            confirmLabel="View cause list"
            onInvalidDate={() => {}}
          />
        </View>
      </View>

      <SearchBar
        value={courtQuery}
        onChangeText={setCourtQuery}
        onSubmit={() => setAppliedCourt(courtQuery.trim())}
        onClear={() => {
          setCourtQuery("");
          setAppliedCourt("");
        }}
        placeholder="Filter by court name (optional)..."
      />

      {preview.resource.state === "loading" ? (
        <SkeletonRows count={4} />
      ) : preview.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          title={preview.resource.error.title}
          message={preview.resource.error.message}
          actionLabel="Retry"
          onAction={preview.reload}
        />
      ) : (
        <>
          {preview.resource.stale ? (
            <OfflineSnapshotBanner
              syncedAt={preview.resource.syncedAt}
              reload={preview.reload}
            />
          ) : null}
          {preview.resource.data.length === 0 ? (
            <Empty
              icon="list-outline"
              title="No hearings on this cause list"
              message={`No scheduled hearings or imported cause list entries were found for ${displayDay(date)}.`}
            />
          ) : (
            <View style={{ gap: 10 }}>
              <SectionRule
                title="Scheduled items"
                count={preview.resource.data.length}
                icon="list-outline"
              />
              {preview.resource.data.map((row, idx) => {
                const tappable = Boolean(onOpenMatter && (row.matter_id || row.file_number.trim()));
                const safeVc = safeHttpsUrl(row.meeting_url);
                const editableRow = Boolean(
                  dec22 &&
                    canWrite &&
                    row.source_ref &&
                    (row.source === "hearings" || row.source === "cause_list_entries"),
                );
                return (
                  <SurfaceCard
                    key={`${row.serial_number}-${idx}`}
                    testID={`cause-list-row-${idx}`}
                    accentColor={colors.brand}
                    onPress={tappable ? () => void handleOpenRow(row) : undefined}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <Text style={[styles.mono, { color: colors.brand, fontFamily: fonts.sansBold }]}>
                        #{row.serial_number}
                        {row.court_number ? ` · Court ${row.court_number}` : ""}
                        {row.item_number ? ` · Item ${row.item_number}` : !row.court_number && row.court_item ? ` · ${row.court_item}` : ""}
                      </Text>
                      {row.file_number ? (
                        <Text style={[styles.mono, { color: colors.brand }]}>
                          {resolvingRow === row.file_number ? "Opening..." : row.file_number}
                        </Text>
                      ) : null}
                    </View>
                    {row.official_source_name || row.official_version ? (
                      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                        <StatusMarker
                          status="verified"
                          label={`Official${row.official_version ? ` v${row.official_version}` : ""}`}
                        />
                        {row.official_list_type ? (
                          <StatusMarker
                            status="info"
                            label={formatEnumLabel(row.official_list_type)}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
                      {row.case_title || row.case_number || "Listed matter"}
                    </Text>
                    <Text style={styles.muted}>
                      {[row.court_name, row.case_number, row.judge_name].filter(Boolean).join(" · ")}
                    </Text>
                    {row.lawyers_appearing ? (
                      <Text style={styles.label}>Counsel: {row.lawyers_appearing}</Text>
                    ) : null}
                    {row.hearing_notes ? (
                      <View style={styles.surfaceInset}>
                        <Text style={styles.label}>Note: {row.hearing_notes}</Text>
                      </View>
                    ) : null}
                    {safeVc || editableRow ? (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
                        {safeVc ? (
                          <ActionChip
                            testID={`cause-list-vc-${idx}`}
                            label="Join virtual hearing"
                            icon="videocam-outline"
                            variant="primary"
                            onPress={() => {
                              void Linking.openURL(safeVc).catch(() => {});
                            }}
                          />
                        ) : null}
                        {editableRow ? (
                          <ActionChip
                            testID={`cause-list-note-btn-${idx}`}
                            label={row.hearing_notes ? "Edit note / item" : "Add note / item"}
                            icon="create-outline"
                            variant="outline"
                            onPress={() => {
                              setNoteRow(row);
                              setNoteText(row.hearing_notes ?? "");
                              setNoteCourtNo(row.court_number ?? "");
                              setNoteItemNo(row.item_number ?? "");
                              setNoteErr(null);
                            }}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </SurfaceCard>
                );
              })}
            </View>
          )}
        </>
      )}

      <SheetModal
        testID="cause-list-note-sheet"
        visible={Boolean(noteRow)}
        title="Cause List Row Note & Item"
        subtitle={noteRow?.case_title || noteRow?.case_number || "Hearing details"}
        onClose={() => {
          if (!savingNote) setNoteRow(null);
        }}
      >
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <FocusedInput
              testID="cause-list-court-no-input"
              label="Court / Room No."
              value={noteCourtNo}
              onChangeText={setNoteCourtNo}
              placeholder="e.g. Court 4"
            />
          </View>
          <View style={{ flex: 1 }}>
            <FocusedInput
              testID="cause-list-item-no-input"
              label="Item No."
              value={noteItemNo}
              onChangeText={setNoteItemNo}
              placeholder="e.g. 12"
            />
          </View>
        </View>
        <FocusedInput
          testID="cause-list-note-input"
          label="Hearing / Cause List Note"
          value={noteText}
          onChangeText={setNoteText}
          placeholder="Instructions, mentioning slot, or pass-over note..."
          multiline
          minHeight={96}
        />
        {noteErr ? <InlineBanner tone="danger" message={noteErr} /> : null}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <ActionChip
            testID="cause-list-note-save-btn"
            label={savingNote ? "Saving..." : "Save Row"}
            icon="checkmark-outline"
            variant="primary"
            disabled={savingNote}
            onPress={() => void saveRowNote(false)}
          />
          {noteRow?.hearing_notes ? (
            <ActionChip
              testID="cause-list-note-clear-btn"
              label="Clear Note"
              icon="trash-outline"
              variant="danger"
              disabled={savingNote}
              onPress={() => void saveRowNote(true)}
            />
          ) : null}
        </View>
      </SheetModal>

      {dec22 ? (
        <OfficialCauseListSheet
          visible={officialOpen}
          dec22={dec22}
          asyncJobs={asyncJobs}
          listingDate={date}
          defaultCourt={appliedCourt || ""}
          canWrite={canWrite}
          onClose={() => setOfficialOpen(false)}
          onUpdated={preview.reload}
        />
      ) : null}
    </ScrollView>
  );
}

export function CaseTrackingScreen({
  parity,
  dec22,
  asyncJobs,
  requestBytes,
  onOpenMatter,
  backHandler,
}: {
  parity: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  requestBytes?: RequestBytes;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
  backHandler?: MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const [openingSourceId, setOpeningSourceId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);
  const [trackingHitIdx, setTrackingHitIdx] = useState<number | null>(null);
  const [searchHits, setSearchHits] = useState<
    {
      cnr_number: string | null;
      case_number: string | null;
      court_name: string | null;
      case_title: string;
      current_status: string | null;
      next_hearing_on: string | null;
    }[]
  >([]);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [extraBookmarks, setExtraBookmarks] = useState<TrackedCaseBookmark[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedBookmark, setSelectedBookmark] = useState<TrackedCaseBookmark | null>(null);
  const [updates, setUpdates] = useState<TrackedCaseUpdate[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [updatesError, setUpdatesError] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    tone: "info" | "success" | "danger";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!backHandler) return;
    if (selectedBookmark) {
      backHandler.current = () => {
        setSelectedBookmark(null);
        setActionBanner(null);
        setUpdatesError(null);
        return true;
      };
      return () => {
        backHandler.current = null;
      };
    }
    backHandler.current = null;
  }, [backHandler, selectedBookmark]);

  const status = useResource("case-tracking:status", (signal) =>
    parity.caseTrackingStatus(signal),
  );
  const bookmarks = useResource("case-tracking:bookmarks", (signal) =>
    parity.listCaseTrackingBookmarks(undefined, null, signal),
  );
  useEffect(() => {
    if (bookmarks.resource.state === "ready") {
      setExtraBookmarks([]);
      setNextCursor(bookmarks.resource.data.next_cursor);
    }
  }, [bookmarks.resource]);

  const runSearch = async () => {
    const q = searchInput.trim();
    if (q.length < 3 || searching) return;
    setSearching(true);
    setSearchErr(null);
    setActionBanner(null);
    try {
      const isCnr = /^[A-Za-z]{4}[0-9A-Za-z]{12}$/.test(q);
      const res = await parity.searchTrackedCases(
        isCnr ? { cnr_number: q.toUpperCase() } : { query: q },
      );
      setSearchHits(res);
      if (!res.length) {
        setActionBanner({
          tone: "info",
          text: "No matching eCourts records returned for this lookup.",
        });
      }
    } catch (err) {
      setSearchErr(readFailure(err).message);
    } finally {
      setSearching(false);
    }
  };

  const openBookmark = async (bm: TrackedCaseBookmark) => {
    setSelectedBookmark(bm);
    setLoadingUpdates(true);
    setUpdatesError(null);
    setActionBanner(null);
    try {
      setUpdates(await parity.listTrackedCaseUpdates(bm.id));
    } catch (err) {
      setUpdates([]);
      setUpdatesError(readFailure(err).message);
    } finally {
      setLoadingUpdates(false);
    }
  };

  const handleRefreshBookmark = async (bm: TrackedCaseBookmark) => {
    setRefreshingId(bm.id);
    setActionBanner(null);
    setUpdatesError(null);
    try {
      const updated = await parity.refreshTrackedCaseBookmark(bm.id);
      setSelectedBookmark(updated);
      setUpdates(await parity.listTrackedCaseUpdates(bm.id));
      bookmarks.reload();
      const msg = "Case status refreshed from court provider.";
      setActionBanner({ tone: "success", text: msg });
      toast.show(msg, "success");
    } catch (err) {
      setActionBanner({ tone: "danger", text: mutationFailureMessage(err) });
    } finally {
      setRefreshingId(null);
    }
  };

  const handleOpenOrderSource = async (
    bookmarkId: string,
    upd: TrackedCaseUpdate,
  ) => {
    const raw = upd.source_url?.trim();
    if (!raw) return;
    if (raw.startsWith("/api/")) {
      if (!requestBytes) {
        toast.show(
          "Order source download requires an active binary session transport.",
          "info",
        );
        return;
      }
      setOpeningSourceId(upd.id);
      try {
        const fetched = await parity.downloadTrackedCaseOrderSource(
          bookmarkId,
          upd.id,
          requestBytes,
          false,
        );
        try {
          if (!fetched.bytes.byteLength) {
            throw new Error("Order document was empty.");
          }
          const ext = fetched.contentType.includes("pdf") ? "pdf" : "html";
          const safeName = `order-${upd.id}.${ext}`;
          const dir = new Directory(Paths.cache, "caseops-court-orders");
          if (!dir.exists) dir.create();
          const targetFile = new File(dir, safeName);
          await targetFile.write(fetched.bytes);
          const shareUri = targetFile.contentUri || targetFile.uri;
          await Share.share({
            title: upd.title,
            message: upd.title,
            url: shareUri,
          });
          toast.show("Order source ready.", "success");
        } finally {
          fetched.bytes.fill(0);
        }
      } catch (err) {
        toast.show(mutationFailureMessage(err), "danger");
      } finally {
        setOpeningSourceId(null);
      }
      return;
    }
    const safe = safeHttpsUrl(raw);
    if (!safe) {
      toast.show("Order link is not a valid https:// address.", "danger");
      return;
    }
    try {
      await Linking.openURL(safe);
    } catch {
      toast.show("Could not open order source link on this device.", "danger");
    }
  };

  if (selectedBookmark) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <RegisterHeader
          eyebrow={selectedBookmark.court_name || "Tracked Case"}
          title={selectedBookmark.case_title}
          subtitle={[selectedBookmark.cnr_number, selectedBookmark.case_number]
            .filter(Boolean)
            .join(" · ")}
        />
        <View style={styles.row}>
          {selectedBookmark.current_status ? (
            <StatusMarker status={selectedBookmark.current_status} />
          ) : null}
          <ActionChip
            label={refreshingId === selectedBookmark.id ? "Refreshing..." : "Refresh now"}
            icon="refresh-outline"
            variant="secondary"
            disabled={refreshingId === selectedBookmark.id}
            onPress={() => void handleRefreshBookmark(selectedBookmark)}
          />
          {selectedBookmark.matter_id ? (
            <ActionChip
              label={selectedBookmark.matter_code || "Open matter"}
              icon="briefcase-outline"
              variant="outline"
              onPress={() =>
                onOpenMatter({
                  id: selectedBookmark.matter_id!,
                  matter_code: selectedBookmark.matter_code ?? "",
                  title: selectedBookmark.case_title,
                })
              }
            />
          ) : null}
        </View>
        {actionBanner ? (
          <InlineBanner tone={actionBanner.tone} message={actionBanner.text} />
        ) : null}
        <SurfaceCard>
          <Text style={styles.label}>
            Stage: {selectedBookmark.current_stage || "Not recorded"}
          </Text>
          <Text style={styles.mono}>
            Next hearing: {formatShortDate(selectedBookmark.next_hearing_on)}
          </Text>
        </SurfaceCard>
        {dec22 ? (
          <BulkOrderImportPanel
            dec22={dec22}
            asyncJobs={asyncJobs}
            parity={parity}
            requestBytes={requestBytes}
            bookmarkId={selectedBookmark.id}
          />
        ) : null}
        <SectionRule title="Case updates" count={updates.length} icon="pulse-outline" />
        {loadingUpdates ? (
          <SkeletonRows count={3} />
        ) : updatesError ? (
          <InlineBanner
            tone="danger"
            message={updatesError}
            actionLabel="Retry"
            onAction={() => void openBookmark(selectedBookmark)}
          />
        ) : updates.length === 0 ? (
          <Empty
            icon="pulse-outline"
            title="No updates recorded yet"
            message="Tap Refresh now to check the court provider for new orders or hearing dates."
          />
        ) : (
          updates.map((upd) => {
            const hasSafeSource = Boolean(
              upd.source_url &&
                (upd.source_url.startsWith("/api/") ||
                  safeHttpsUrl(upd.source_url)),
            );
            return (
              <SurfaceCard key={upd.id} accentColor={colors.info}>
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
                    style={[
                      styles.sectionLabel,
                      { color: colors.info, flex: 1, minWidth: 0 },
                    ]}
                  >
                    {formatEnumLabel(upd.update_type)}
                  </Text>
                  <Text style={[styles.mono, { flexShrink: 0 }]}>
                    {formatShortDate(upd.order_date ?? upd.hearing_date ?? upd.created_at)}
                  </Text>
                </View>
                <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                  {upd.title}
                </Text>
                {upd.summary ? <Text style={styles.body}>{upd.summary}</Text> : null}
                {upd.ai_summary ? (
                  <Text style={styles.muted}>AI Summary: {upd.ai_summary}</Text>
                ) : null}
                {hasSafeSource ? (
                  <View style={styles.row}>
                    <ActionChip
                      testID={`case-update-source-${upd.id}`}
                      label={
                        openingSourceId === upd.id
                          ? "Opening..."
                          : "Open order source"
                      }
                      icon="open-outline"
                      variant="outline"
                      disabled={openingSourceId !== null}
                      onPress={() =>
                        void handleOpenOrderSource(selectedBookmark.id, upd)
                      }
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            );
          })
        )}
      </ScrollView>
    );
  }

  const allBookmarks =
    bookmarks.resource.state === "ready"
      ? [...bookmarks.resource.data.bookmarks, ...extraBookmarks]
      : [];

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={bookmarks.resource.state === "loading"}
          onRefresh={bookmarks.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-case-tracking"
        title="Case tracking"
        subtitle="Track court cases for new orders and hearing dates."
      />

      {status.resource.state === "ready" && !status.resource.data.enabled ? (
        <InlineBanner
          tone="info"
          title="Automated sync status"
          message={
            status.resource.data.reason ||
            "External case-tracking sync is currently disabled for this workspace. Saved bookmarks remain readable below."
          }
        />
      ) : null}

      <SearchBar
        value={searchInput}
        onChangeText={setSearchInput}
        onSubmit={() => void runSearch()}
        onClear={() => {
          setSearchInput("");
          setSearchHits([]);
          setSearchErr(null);
        }}
        placeholder="Lookup 16-char CNR or case number..."
      />

      {searchErr ? <InlineBanner tone="danger" message={searchErr} /> : null}
      {actionBanner ? (
        <InlineBanner tone={actionBanner.tone} message={actionBanner.text} />
      ) : null}
      {searching ? <SkeletonRows count={2} /> : null}

      {searchHits.length > 0 ? (
        <View style={{ gap: 8 }}>
          <SectionRule title="Lookup results" count={searchHits.length} icon="search-outline" />
          {searchHits.map((hit, idx) => (
            <SurfaceCard key={idx} accentColor={colors.success}>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15 }}>
                {hit.case_title}
              </Text>
              <Text style={styles.mono}>
                {[hit.cnr_number, hit.case_number, hit.court_name].filter(Boolean).join(" · ")}
              </Text>
              <ActionChip
                label={trackingHitIdx === idx ? "Adding..." : "Track this case"}
                icon="bookmark-outline"
                variant="primary"
                disabled={trackingHitIdx !== null}
                onPress={async () => {
                  setTrackingHitIdx(idx);
                  setSearchErr(null);
                  try {
                    await parity.createTrackedCaseBookmark({
                      case_title: hit.case_title,
                      cnr_number: hit.cnr_number,
                      case_number: hit.case_number,
                      court_name: hit.court_name,
                      current_status: hit.current_status,
                      next_hearing_on: hit.next_hearing_on,
                    });
                    setSearchHits([]);
                    const msg = "Case added to tracked bookmarks.";
                    setActionBanner({ tone: "success", text: msg });
                    toast.show(msg, "success");
                    bookmarks.reload();
                  } catch (err) {
                    setSearchErr(mutationFailureMessage(err));
                  } finally {
                    setTrackingHitIdx(null);
                  }
                }}
              />
            </SurfaceCard>
          ))}
        </View>
      ) : null}

      {bookmarks.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : bookmarks.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          message={bookmarks.resource.error.message}
          actionLabel="Retry"
          onAction={bookmarks.reload}
        />
      ) : allBookmarks.length === 0 ? (
        <Empty
          icon="pulse-outline"
          title="No tracked cases yet"
          message="Search by 16-character CNR number or case number above to bookmark and monitor court updates."
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title="Tracked cases"
            count={allBookmarks.length}
            icon="bookmark-outline"
          />
          {allBookmarks.map((bm) => (
            <SurfaceCard
              key={bm.id}
              accentColor={colors.success}
              onPress={() => void openBookmark(bm)}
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
                  {bm.cnr_number || bm.case_number || "Tracked"}
                </Text>
                {bm.current_status ? (
                  <View style={{ flexShrink: 0 }}>
                    <StatusMarker status={bm.current_status} />
                  </View>
                ) : null}
              </View>
              <Text style={{ color: colors.ink, fontFamily: fonts.sansBold, fontSize: 15.5 }}>
                {bm.case_title}
              </Text>
              <Text style={styles.muted}>
                {[
                  bm.court_name,
                  bm.next_hearing_on ? `Next ${formatShortDate(bm.next_hearing_on)}` : null,
                  `${bm.update_count} update${bm.update_count === 1 ? "" : "s"}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </SurfaceCard>
          ))}
          {nextCursor ? (
            <ActionChip
              label={loadingMore ? "Loading..." : "Load more tracked cases"}
              variant="outline"
              fullWidth
              disabled={loadingMore}
              onPress={async () => {
                if (!nextCursor || loadingMore) return;
                setLoadingMore(true);
                try {
                  const page = await parity.listCaseTrackingBookmarks(undefined, nextCursor);
                  setExtraBookmarks((prev) => [...prev, ...page.bookmarks]);
                  setNextCursor(page.next_cursor);
                } catch (err) {
                  toast.show(mutationFailureMessage(err), "danger");
                } finally {
                  setLoadingMore(false);
                }
              }}
            />
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}
