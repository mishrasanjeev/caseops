import React, { useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import {
  ActionChip,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import { colors, styles } from "../../components/theme";
import { adjacentCalendarDay } from "../../domain/calendar-date";
import { displayDay, localDay } from "../../domain/contracts";
import { readFailure } from "../../domain/repository";
import type {
  TrackedCaseBookmark,
  TrackedCaseUpdate,
  WorkspaceParityRepository,
} from "../../domain/workspace-parity";
import { useResource } from "../useResource";

export function CauseListScreen({
  parity,
  initialDate,
}: {
  parity: WorkspaceParityRepository;
  initialDate?: string;
}) {
  const [date, setDate] = useState(initialDate ?? localDay());
  const [courtQuery, setCourtQuery] = useState("");
  const [appliedCourt, setAppliedCourt] = useState("");

  const preview = useResource(
    `cause-list:${date}:${appliedCourt}`,
    (signal) => parity.causeListPreview(date, appliedCourt || undefined, signal),
  );

  const prev = adjacentCalendarDay(date, -1);
  const next = adjacentCalendarDay(date, 1);

  return (
    <ScrollView
      refreshControl={
        <RefreshControl
          refreshing={preview.resource.state === "loading"}
          onRefresh={preview.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-cause-list"
        eyebrow="Court Operations"
        title="Cause List"
        subtitle={displayDay(date)}
        action={
          <ActionChip
            label="Today"
            variant="outline"
            onPress={() => setDate(localDay())}
          />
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
          <NativeDatePicker value={date} onChange={setDate} onInvalidDate={() => {}} />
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
      ) : preview.resource.data.length === 0 ? (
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
          {preview.resource.data.map((row, idx) => (
            <SurfaceCard key={`${row.serial_number}-${idx}`} accentColor={colors.accent}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.mono, { color: colors.accent, fontWeight: "700" }]}>
                  #{row.serial_number} {row.court_item ? `· ${row.court_item}` : ""}
                </Text>
                {row.file_number ? (
                  <Text style={styles.mono}>{row.file_number}</Text>
                ) : null}
              </View>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                {row.case_title || row.case_number || "Listed matter"}
              </Text>
              <Text style={styles.muted}>
                {[row.court_name, row.case_number, row.judge_name].filter(Boolean).join(" · ")}
              </Text>
              {row.lawyers_appearing ? (
                <Text style={styles.label}>Counsel: {row.lawyers_appearing}</Text>
              ) : null}
            </SurfaceCard>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

export function CaseTrackingScreen({
  parity,
  onOpenMatter,
}: {
  parity: WorkspaceParityRepository;
  onOpenMatter: (matter: { id: string; matter_code: string; title: string }) => void;
}) {
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);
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
  const [selectedBookmark, setSelectedBookmark] = useState<TrackedCaseBookmark | null>(null);
  const [updates, setUpdates] = useState<TrackedCaseUpdate[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const status = useResource("case-tracking:status", (signal) =>
    parity.caseTrackingStatus(signal),
  );
  const bookmarks = useResource("case-tracking:bookmarks", (signal) =>
    parity.listCaseTrackingBookmarks(undefined, null, signal),
  );

  const runSearch = async () => {
    const q = searchInput.trim();
    if (q.length < 3 || searching) return;
    setSearching(true);
    setSearchErr(null);
    setActionMsg(null);
    try {
      const isCnr = /^[A-Za-z]{4}[0-9A-Za-z]{12}$/.test(q);
      const res = await parity.searchTrackedCases(
        isCnr ? { cnr_number: q.toUpperCase() } : { query: q },
      );
      setSearchHits(res);
      if (!res.length) setActionMsg("No matching eCourts records returned for this lookup.");
    } catch (err) {
      setSearchErr(readFailure(err).message);
    } finally {
      setSearching(false);
    }
  };

  const openBookmark = async (bm: TrackedCaseBookmark) => {
    setSelectedBookmark(bm);
    setLoadingUpdates(true);
    try {
      setUpdates(await parity.listTrackedCaseUpdates(bm.id));
    } catch {
      setUpdates([]);
    } finally {
      setLoadingUpdates(false);
    }
  };

  const handleRefreshBookmark = async (bm: TrackedCaseBookmark) => {
    setRefreshingId(bm.id);
    setActionMsg(null);
    try {
      const updated = await parity.refreshTrackedCaseBookmark(bm.id);
      setSelectedBookmark(updated);
      setUpdates(await parity.listTrackedCaseUpdates(bm.id));
      bookmarks.reload();
      setActionMsg("Case status refreshed from provider.");
    } catch (err) {
      setActionMsg(readFailure(err).message);
    } finally {
      setRefreshingId(null);
    }
  };

  if (selectedBookmark) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="All tracked cases"
          icon="arrow-back-outline"
          variant="outline"
          onPress={() => setSelectedBookmark(null)}
        />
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
            onPress={() => handleRefreshBookmark(selectedBookmark)}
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
        {actionMsg ? <InlineBanner tone="info" message={actionMsg} /> : null}
        <SurfaceCard>
          <Text style={styles.label}>
            Stage: {selectedBookmark.current_stage || "Not recorded"}
          </Text>
          <Text style={styles.mono}>
            Next hearing: {formatShortDate(selectedBookmark.next_hearing_on)}
          </Text>
        </SurfaceCard>
        <SectionRule title="Case updates" count={updates.length} icon="pulse-outline" />
        {loadingUpdates ? (
          <SkeletonRows count={3} />
        ) : updates.length === 0 ? (
          <Empty
            icon="pulse-outline"
            title="No updates recorded yet"
            message="Tap Refresh now to check the court provider for new orders or hearing dates."
          />
        ) : (
          updates.map((upd) => (
            <SurfaceCard key={upd.id} accentColor={colors.info}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.sectionLabel, { color: colors.info }]}>
                  {formatEnumLabel(upd.update_type)}
                </Text>
                <Text style={styles.mono}>
                  {formatShortDate(upd.order_date ?? upd.hearing_date ?? upd.created_at)}
                </Text>
              </View>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                {upd.title}
              </Text>
              {upd.summary ? <Text style={styles.body}>{upd.summary}</Text> : null}
              {upd.ai_summary ? (
                <Text style={styles.muted}>Summary: {upd.ai_summary}</Text>
              ) : null}
            </SurfaceCard>
          ))
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView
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
        eyebrow="eCourts & Courts Sync"
        title="Case Tracking"
        subtitle="Track CNR & case numbers for new court orders and next hearing dates."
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
        onSubmit={runSearch}
        onClear={() => {
          setSearchInput("");
          setSearchHits([]);
        }}
        placeholder="Lookup 16-char CNR or case number..."
      />

      {searchErr ? <InlineBanner tone="danger" message={searchErr} /> : null}
      {actionMsg ? <InlineBanner tone="info" message={actionMsg} /> : null}
      {searching ? <SkeletonRows count={2} /> : null}

      {searchHits.length > 0 ? (
        <View style={{ gap: 8 }}>
          <SectionRule title="Lookup results" count={searchHits.length} icon="search-outline" />
          {searchHits.map((hit, idx) => (
            <SurfaceCard key={idx} accentColor={colors.success}>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                {hit.case_title}
              </Text>
              <Text style={styles.mono}>
                {[hit.cnr_number, hit.case_number, hit.court_name].filter(Boolean).join(" · ")}
              </Text>
              <ActionChip
                label="Track this case"
                icon="bookmark-outline"
                variant="primary"
                onPress={async () => {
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
                    setActionMsg("Case added to tracked bookmarks.");
                    bookmarks.reload();
                  } catch (err) {
                    setSearchErr(readFailure(err).message);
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
        <InlineBanner tone="danger" message={bookmarks.resource.error.message} />
      ) : bookmarks.resource.data.bookmarks.length === 0 ? (
        <Empty
          icon="pulse-outline"
          title="No tracked cases yet"
          message="Search by 16-character CNR number or case number above to bookmark and monitor court updates."
        />
      ) : (
        <View style={{ gap: 8 }}>
          <SectionRule
            title="Tracked cases"
            count={bookmarks.resource.data.bookmarks.length}
            icon="bookmark-outline"
          />
          {bookmarks.resource.data.bookmarks.map((bm) => (
            <SurfaceCard
              key={bm.id}
              accentColor={colors.success}
              onPress={() => openBookmark(bm)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={[styles.mono, { color: colors.brand, fontWeight: "700" }]}>
                  {bm.cnr_number || bm.case_number || "Tracked"}
                </Text>
                {bm.current_status ? <StatusMarker status={bm.current_status} /> : null}
              </View>
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>
                {bm.case_title}
              </Text>
              <Text style={styles.muted}>
                {[
                  bm.court_name,
                  bm.next_hearing_on ? `Next ${formatShortDate(bm.next_hearing_on)}` : null,
                  `${bm.update_count} updates`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </SurfaceCard>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
