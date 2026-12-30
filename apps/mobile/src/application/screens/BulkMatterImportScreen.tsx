import React, { useMemo, useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import {
  ActionChip,
  ChamberIcon,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  ScreenKeyboardScroll,
  SearchBar,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDateTime,
  useToast,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, radii, styles } from "../../components/theme";
import type { MatterRef } from "../../domain/contracts";
import {
  buildBulkMatterCreateCsv,
  extractImportForumCandidates,
  pickSpreadsheetDocument,
  saveAndOpenExportFile,
  type BulkMatterQuickRowInput,
  type MatterImportJob,
  type MatterImportJobStatus,
  type MatterImportRowRecord,
  type MattersBulkLitigantRepository,
  type PickedSpreadsheetFile,
} from "../../domain/matters-bulk-litigant";
import { mutationFailureMessage } from "../../domain/repository";
import { useResource } from "../useResource";

type BulkImportTab = "upload" | "quick" | "history";

type QuickRowDraft = BulkMatterQuickRowInput & { key: string };

const MATTER_TYPE_OPTIONS = [
  { value: "Litigation", label: "Litigation" },
  { value: "Arbitration", label: "Arbitration" },
  { value: "Advisory", label: "Advisory" },
  { value: "Corporate", label: "Corporate" },
  { value: "Intellectual Property", label: "IP" },
] as const;

const FORUM_OPTIONS = [
  { value: "high_court", label: "High Court" },
  { value: "supreme_court", label: "Supreme Court" },
  { value: "lower_court", label: "District Court" },
  { value: "tribunal", label: "Tribunal" },
  { value: "arbitration", label: "Arbitration" },
  { value: "advisory", label: "Advisory" },
] as const;

const HISTORY_STATUS_OPTIONS: Array<{ value: MatterImportJobStatus | "all"; label: string }> = [
  { value: "all", label: "All" },
  { value: "validated", label: "Validated" },
  { value: "completed", label: "Completed" },
  { value: "completed_with_errors", label: "Completed with errors" },
  { value: "cancelled", label: "Cancelled" },
  { value: "failed", label: "Failed" },
];

function createEmptyQuickRow(index: number): QuickRowDraft {
  return {
    key: `quick-row-${index}-${Date.now()}`,
    title: "",
    matter_type: "Litigation",
    practice_area: "Commercial",
    client_name: "",
    opposing_party_name: "",
    forum_level: "high_court",
    court_name: "",
    case_number: "",
    next_hearing_on: "",
  };
}

function normalizedField(row: MatterImportRowRecord, key: string): string | null {
  const val = row.normalized[key];
  if (val === null || val === undefined) return null;
  const text = String(val).trim();
  return text || null;
}

export function BulkMatterImportScreen({
  repo,
  capabilities,
  onImported,
  onOpenMatter,
}: {
  repo: MattersBulkLitigantRepository;
  capabilities?: readonly string[];
  onImported?: () => void;
  onOpenMatter?: (matter: MatterRef) => void;
}) {
  const toast = useToast();
  const canBulkImport =
    !capabilities ||
    capabilities.length === 0 ||
    capabilities.includes("matters:bulk_import");

  const [tab, setTab] = useState<BulkImportTab>("upload");
  const [selectedFile, setSelectedFile] = useState<PickedSpreadsheetFile | null>(null);
  const [job, setJob] = useState<MatterImportJob | null>(null);
  const [busyAction, setBusyAction] = useState<
    "template-csv" | "template-xlsx" | "pick" | "preview" | "commit" | "cancel" | "errors" | "history-detail" | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Quick Multi-Row Builder state (starts with 2 rows)
  const [quickRows, setQuickRows] = useState<QuickRowDraft[]>(() => [
    createEmptyQuickRow(1),
    createEmptyQuickRow(2),
  ]);
  const [rowCounter, setRowCounter] = useState(3);

  // History filter state
  const [historyQuery, setHistoryQuery] = useState("");
  const [appliedHistoryQuery, setAppliedHistoryQuery] = useState("");
  const [historyStatus, setHistoryStatus] = useState<MatterImportJobStatus | "all">("all");
  const [historyRev, setHistoryRev] = useState(0);

  const history = useResource(
    `bulk-matter-import-history:${appliedHistoryQuery}:${historyStatus}:${historyRev}`,
    (signal) =>
      repo.getMatterImportHistory(
        {
          q: appliedHistoryQuery || undefined,
          status: historyStatus === "all" ? undefined : historyStatus,
          limit: 50,
        },
        signal,
      ),
    canBulkImport,
  );

  const orderedRows = useMemo(() => {
    if (!job) return [];
    const invalidOrFailed = job.rows.filter(
      (row) => row.status !== "duplicate" && row.errors.length > 0,
    );
    const duplicates = job.rows.filter((row) => row.status === "duplicate");
    const clean = job.rows
      .filter((row) => row.status !== "duplicate" && row.errors.length === 0)
      .slice(0, 60);
    return [...invalidOrFailed, ...duplicates, ...clean];
  }, [job]);

  const conflictHoldCount = useMemo(() => {
    if (!job) return 0;
    const fromRows = job.rows.filter((r) => Boolean(r.normalized.conflict_hold)).length;
    return Math.max(job.conflict_hold_count, fromRows);
  }, [job]);

  const hasErrorRows = Boolean(
    job &&
      (job.invalid_rows > 0 ||
        job.failed_count > 0 ||
        job.rows.some((r) => r.errors.length > 0)),
  );

  const canCommit = Boolean(
    job && job.status === "validated" && job.valid_rows > 0 && !busyAction,
  );

  const handleDownloadTemplate = async (format: "csv" | "xlsx") => {
    if (busyAction) return;
    setBusyAction(format === "csv" ? "template-csv" : "template-xlsx");
    setActionError(null);
    try {
      const downloaded = await repo.downloadMatterImportTemplate(format);
      await saveAndOpenExportFile(downloaded);
      toast.show(`Opened ${format.toUpperCase()} matter import template.`, "success");
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not download the matter import template.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickSpreadsheet = async () => {
    if (busyAction) return;
    setBusyAction("pick");
    setActionError(null);
    try {
      const picked = await pickSpreadsheetDocument();
      if (!picked) return;
      setSelectedFile(picked);
      setJob(null);
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not select spreadsheet file.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewSelectedFile = async () => {
    if (!selectedFile || busyAction) return;
    setBusyAction("preview");
    setActionError(null);
    try {
      const result = await repo.previewMatterImport({
        uri: selectedFile.uri,
        name: selectedFile.name,
        mimeType: selectedFile.mimeType,
        bytes: selectedFile.bytes,
      });
      setJob(result);
      setHistoryRev((n) => n + 1);
      const dupNote = result.duplicate_rows
        ? ` ${result.duplicate_rows} duplicate row(s) will be skipped.`
        : "";
      if (result.invalid_rows > 0) {
        toast.show(
          `${result.invalid_rows} row(s) need correction before import.${dupNote}`,
          "warning",
        );
      } else {
        toast.show(
          `Validated ${result.valid_rows} matter row(s).${dupNote}`,
          "success",
        );
      }
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not validate the uploaded file.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickPreview = async () => {
    if (busyAction) return;
    const filled = quickRows.filter((row) => row.title.trim().length > 0);
    if (filled.length === 0) {
      setActionError("Enter at least one matter title before previewing.");
      return;
    }
    setBusyAction("preview");
    setActionError(null);
    try {
      const csvText = buildBulkMatterCreateCsv(quickRows);
      const result = await repo.previewMatterImportCsvText(
        csvText,
        "mobile-quick-matters.csv",
      );
      setJob(result);
      setHistoryRev((n) => n + 1);
      toast.show(
        result.invalid_rows > 0
          ? `${result.valid_rows} valid, ${result.invalid_rows} row(s) need fixes.`
          : `All ${result.valid_rows} quick-entry rows passed server validation.`,
        result.invalid_rows > 0 ? "warning" : "success",
      );
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not validate quick-entry rows.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCommit = async () => {
    if (!job || !canCommit) return;
    setBusyAction("commit");
    setActionError(null);
    try {
      const committed = await repo.commitMatterImport(job.id);
      setJob(committed.job);
      setHistoryRev((n) => n + 1);
      onImported?.();
      const dupNote = committed.job.duplicate_rows
        ? `; ${committed.job.duplicate_rows} skipped`
        : "";
      const holdNote =
        committed.job.conflict_hold_count > 0
          ? `; ${committed.job.conflict_hold_count} on conflict hold`
          : "";
      toast.show(
        `Created ${committed.job.created_count} matter(s)${holdNote}${dupNote}.`,
        committed.job.failed_count > 0 ? "warning" : "success",
      );
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not commit matter import.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelJob = async () => {
    if (!job || busyAction) return;
    setBusyAction("cancel");
    setActionError(null);
    try {
      const cancelled = await repo.cancelMatterImport(job.id);
      setJob(cancelled);
      setHistoryRev((n) => n + 1);
      toast.show("Matter import cancelled.", "info");
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not cancel matter import.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadErrors = async () => {
    if (!job || busyAction) return;
    setBusyAction("errors");
    setActionError(null);
    try {
      const file = await repo.downloadMatterImportErrors(job.id, job.rows);
      await saveAndOpenExportFile(file);
      toast.show("Opened row error report CSV.", "success");
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not download import errors.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleInspectHistoryJob = async (jobId: string) => {
    if (busyAction) return;
    setBusyAction("history-detail");
    setActionError(null);
    try {
      const loaded = await repo.getMatterImportJob(jobId);
      setJob(loaded);
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not load import details.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const updateQuickRow = (key: string, patch: Partial<BulkMatterQuickRowInput>) => {
    setQuickRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };

  if (!canBulkImport) {
    return (
      <ScreenKeyboardScroll>
        <RegisterHeader
          testID="screen-bulk-matter-import"
          eyebrow="Matters"
          title="Bulk create matters"
          subtitle="Available to Owners, Administrators, and delegated Matter Managers."
        />
        <Empty
          icon="lock-closed-outline"
          title="Permission required"
          message="Ask a workspace Owner to grant the bulk matter import capability before uploading or creating matters in bulk."
        />
      </ScreenKeyboardScroll>
    );
  }

  return (
    <ScreenKeyboardScroll
      refreshControl={
        tab === "history" ? (
          <RefreshControl
            refreshing={history.resource.state === "loading"}
            onRefresh={() => setHistoryRev((n) => n + 1)}
            tintColor={colors.brand}
          />
        ) : undefined
      }
    >
      <RegisterHeader
        testID="screen-bulk-matter-import"
        eyebrow="Matters · Bulk Onboarding"
        title="Bulk create matters"
        subtitle="Validate CSV/Excel workbooks or enter multiple matters at once through the canonical conflict and duplicate checks."
      />

      <HorizontalTabStrip<BulkImportTab>
        value={tab}
        onChange={(nextTab) => {
          setTab(nextTab);
          setActionError(null);
        }}
        tabs={[
          { value: "upload", label: "Upload CSV / Excel", testID: "bulk-import-tab-upload" },
          { value: "quick", label: "Quick Multi-Row", testID: "bulk-import-tab-quick" },
          { value: "history", label: "History", testID: "bulk-import-tab-history" },
        ]}
      />

      {actionError ? <InlineBanner tone="danger" message={actionError} /> : null}

      {tab === "upload" ? (
        <SurfaceCard testID="bulk-import-upload-card">
          <SectionRule title="1. Download template" icon="download-outline" />
          <Text style={styles.muted}>
            Use the official CaseOps template (up to 5 MiB). Blank cells are skipped safely and formulas are rejected.
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <ActionChip
              testID="bulk-import-dl-csv"
              label={busyAction === "template-csv" ? "Preparing CSV..." : "CSV template"}
              icon="document-text-outline"
              variant="outline"
              disabled={Boolean(busyAction)}
              onPress={() => void handleDownloadTemplate("csv")}
            />
            <ActionChip
              testID="bulk-import-dl-xlsx"
              label={busyAction === "template-xlsx" ? "Preparing Excel..." : "Excel (XLSX) template"}
              icon="grid-outline"
              variant="outline"
              disabled={Boolean(busyAction)}
              onPress={() => void handleDownloadTemplate("xlsx")}
            />
          </View>

          <SectionRule title="2. Select & validate file" icon="cloud-upload-outline" />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <ActionChip
              testID="bulk-import-pick-file"
              label={busyAction === "pick" ? "Opening picker..." : "Choose CSV / XLSX"}
              icon="folder-open-outline"
              variant="secondary"
              disabled={Boolean(busyAction)}
              onPress={() => void handlePickSpreadsheet()}
            />
            <ActionChip
              testID="bulk-import-preview-file"
              label={busyAction === "preview" ? "Validating..." : "Preview & Validate"}
              icon="checkmark-circle-outline"
              variant="primary"
              disabled={!selectedFile || Boolean(busyAction)}
              onPress={() => void handlePreviewSelectedFile()}
            />
          </View>
          {selectedFile ? (
            <View
              testID="bulk-import-selected-file"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                backgroundColor: colors.surfaceMuted,
                borderRadius: radii.md,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            >
              <ChamberIcon name="document-outline" size={16} color={colors.brand} />
              <Text style={[styles.body, { flex: 1 }]} numberOfLines={1}>
                {selectedFile.name} · {(selectedFile.size / 1024).toFixed(1)} KB
              </Text>
            </View>
          ) : null}
        </SurfaceCard>
      ) : null}

      {tab === "quick" ? (
        <View style={{ gap: 10 }} testID="bulk-import-quick-builder">
          <InlineBanner
            tone="info"
            message="Add two or more matters below and run server validation to check duplicates, forum matching, and conflict holds before creating them."
          />
          {quickRows.map((row, idx) => (
            <SurfaceCard key={row.key} testID={`bulk-import-quick-row-${idx}`}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <Text style={[styles.heading, { fontSize: 15 }]}>
                  Matter #{idx + 1}
                </Text>
                {quickRows.length > 1 ? (
                  <ActionChip
                    testID={`bulk-import-remove-row-${idx}`}
                    label="Remove"
                    icon="trash-outline"
                    variant="outline"
                    onPress={() =>
                      setQuickRows((prev) => prev.filter((item) => item.key !== row.key))
                    }
                  />
                ) : null}
              </View>

              <FocusedInput
                testID={`quick-row-title-${idx}`}
                label="Matter title *"
                value={row.title}
                onChangeText={(val) => updateQuickRow(row.key, { title: val })}
                placeholder="e.g., Acme Industries v. Northstar Supplies"
              />

              <View style={{ gap: 4 }}>
                <Text style={styles.fieldLabel}>Matter type</Text>
                <FilterChipRow
                  value={row.matter_type || "Litigation"}
                  onChange={(val) => updateQuickRow(row.key, { matter_type: val })}
                  options={[...MATTER_TYPE_OPTIONS]}
                />
              </View>

              <FocusedInput
                testID={`quick-row-client-${idx}`}
                label="Client name"
                value={row.client_name ?? ""}
                onChangeText={(val) => updateQuickRow(row.key, { client_name: val })}
                placeholder="e.g., Acme Industries Pvt. Ltd."
              />

              <FocusedInput
                testID={`quick-row-opposing-${idx}`}
                label="Opposing party"
                value={row.opposing_party_name ?? ""}
                onChangeText={(val) =>
                  updateQuickRow(row.key, { opposing_party_name: val })
                }
                placeholder="e.g., Northstar Supplies"
              />

              <View style={{ gap: 4 }}>
                <Text style={styles.fieldLabel}>Forum</Text>
                <FilterChipRow
                  value={row.forum_level || "high_court"}
                  onChange={(val) => updateQuickRow(row.key, { forum_level: val })}
                  options={[...FORUM_OPTIONS]}
                />
              </View>

              <FocusedInput
                testID={`quick-row-court-${idx}`}
                label="Court / Tribunal"
                value={row.court_name ?? ""}
                onChangeText={(val) => updateQuickRow(row.key, { court_name: val })}
                placeholder="e.g., Delhi High Court"
              />

              <FocusedInput
                testID={`quick-row-case-number-${idx}`}
                label="Case number"
                value={row.case_number ?? ""}
                onChangeText={(val) => updateQuickRow(row.key, { case_number: val })}
                placeholder="e.g., CS(COMM) 123/2026"
              />

              <FocusedInput
                testID={`quick-row-hearing-${idx}`}
                label="Next hearing date (YYYY-MM-DD)"
                value={row.next_hearing_on ?? ""}
                onChangeText={(val) =>
                  updateQuickRow(row.key, { next_hearing_on: val })
                }
                placeholder="2026-08-15"
              />
            </SurfaceCard>
          ))}

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <ActionChip
              testID="bulk-import-add-row"
              label="Add matter row"
              icon="add-circle-outline"
              variant="outline"
              onPress={() => {
                setQuickRows((prev) => [...prev, createEmptyQuickRow(rowCounter)]);
                setRowCounter((n) => n + 1);
              }}
            />
            <ActionChip
              testID="bulk-import-quick-preview"
              label={busyAction === "preview" ? "Validating..." : "Preview & Validate"}
              icon="checkmark-circle-outline"
              variant="primary"
              disabled={Boolean(busyAction)}
              onPress={() => void handleQuickPreview()}
            />
          </View>
        </View>
      ) : null}

      {tab === "history" ? (
        <View style={{ gap: 10 }} testID="bulk-import-history-panel">
          <SearchBar
            testID="bulk-import-history-search"
            submitTestID="bulk-import-history-search-submit"
            value={historyQuery}
            onChangeText={setHistoryQuery}
            onSubmit={() => setAppliedHistoryQuery(historyQuery.trim())}
            onClear={() => {
              setHistoryQuery("");
              setAppliedHistoryQuery("");
            }}
            placeholder="Search imports by filename or uploader..."
          />
          <FilterChipRow
            value={historyStatus}
            onChange={setHistoryStatus}
            options={HISTORY_STATUS_OPTIONS}
          />

          {history.resource.state === "loading" ? (
            <SkeletonRows count={3} />
          ) : history.resource.state === "error" ? (
            <InlineBanner
              tone="danger"
              title={history.resource.error.title}
              message={history.resource.error.message}
              actionLabel="Retry"
              onAction={() => setHistoryRev((n) => n + 1)}
            />
          ) : history.resource.data.imports.length === 0 ? (
            <Empty
              icon="file-tray-outline"
              title="No import jobs found"
              message="Validated and committed bulk matter imports will appear here for review and audit."
            />
          ) : (
            history.resource.data.imports.map((item) => (
              <SurfaceCard
                key={item.id}
                testID={`bulk-import-history-job-${item.id}`}
                onPress={() => void handleInspectHistoryJob(item.id)}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansSemiBold,
                      fontSize: 15,
                      flex: 1,
                    }}
                    numberOfLines={1}
                  >
                    {item.filename}
                  </Text>
                  <StatusMarker status={item.status} label={formatEnumLabel(item.status)} />
                </View>
                <Text style={styles.muted}>
                  {[
                    `${item.total_rows} rows`,
                    `${item.created_count} imported`,
                    item.duplicate_rows > 0 ? `${item.duplicate_rows} duplicates` : null,
                    item.invalid_rows > 0 ? `${item.invalid_rows} errors` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <Text style={styles.label}>
                  {[
                    item.uploaded_by_name || item.uploaded_by_email,
                    item.created_at ? formatShortDateTime(item.created_at) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </SurfaceCard>
            ))
          )}
        </View>
      ) : null}

      {job ? (
        <View style={{ gap: 10 }} testID="bulk-import-job-summary">
          <SectionRule
            title={`Validation preview · ${job.filename}`}
            count={job.total_rows}
            icon="analytics-outline"
          />

          <CounterStrip
            items={[
              { key: "total", label: "Total", value: job.total_rows },
              { key: "valid", label: "Valid", value: job.valid_rows, tone: "success" },
              { key: "duplicates", label: "Duplicates", value: job.duplicate_rows },
              {
                key: "errors",
                label: "Errors",
                value: job.invalid_rows,
                tone: job.invalid_rows > 0 ? "danger" : "default",
              },
              { key: "imported", label: "Imported", value: job.created_count, tone: "success" },
              {
                key: "failed",
                label: "Failed",
                value: job.failed_count,
                tone: job.failed_count > 0 ? "danger" : "default",
              },
            ]}
          />

          {conflictHoldCount > 0 ? (
            <InlineBanner
              testID="bulk-import-conflict-hold-banner"
              tone="warning"
              title={`${conflictHoldCount} row${conflictHoldCount === 1 ? "" : "s"} flagged for conflict hold`}
              message={
                job.status === "validated"
                  ? "Potential party conflicts were detected. Those matters will be placed on conflict hold on commit while conflict-free rows activate normally."
                  : "Those matters were placed on conflict hold and require Partner, Admin, or Owner clearance before activation."
              }
            />
          ) : null}

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {job.status === "validated" ? (
              <ActionChip
                testID="bulk-import-commit-btn"
                label={
                  busyAction === "commit"
                    ? "Importing..."
                    : `Confirm Import (${job.valid_rows})`
                }
                icon="checkmark-done-outline"
                variant="primary"
                disabled={!canCommit}
                onPress={() => void handleCommit()}
              />
            ) : null}
            {job.status === "validated" ? (
              <ActionChip
                testID="bulk-import-cancel-btn"
                label={busyAction === "cancel" ? "Cancelling..." : "Cancel"}
                icon="close-circle-outline"
                variant="outline"
                disabled={Boolean(busyAction)}
                onPress={() => void handleCancelJob()}
              />
            ) : null}
            {hasErrorRows ? (
              <ActionChip
                testID="bulk-import-download-errors"
                label={
                  busyAction === "errors" ? "Preparing CSV..." : "Download Error CSV"
                }
                icon="download-outline"
                variant="outline"
                disabled={Boolean(busyAction)}
                onPress={() => void handleDownloadErrors()}
              />
            ) : null}
          </View>

          {orderedRows.map((row) => {
            const title = normalizedField(row, "title") ?? "Untitled row";
            const code = normalizedField(row, "matter_code");
            const client = normalizedField(row, "client_name");
            const opposing = normalizedField(row, "opposing_party_name") ?? normalizedField(row, "opposing_party");
            const court = normalizedField(row, "court_name");
            const caseNumber = normalizedField(row, "case_number");
            const nextHearing = normalizedField(row, "next_hearing_on");
            const candidates = extractImportForumCandidates(row);
            const hasConflictHold = Boolean(row.normalized.conflict_hold);

            return (
              <SurfaceCard
                key={`${row.id}-${row.row_number}`}
                testID={`bulk-import-row-${row.row_number}`}
                accentColor={
                  row.status === "invalid" || row.status === "failed"
                    ? colors.danger
                    : row.status === "created" || row.status === "valid"
                      ? colors.success
                      : colors.muted
                }
                onPress={
                  row.created_matter_id && onOpenMatter
                    ? () =>
                        onOpenMatter({
                          id: row.created_matter_id!,
                          title,
                          matter_code: code ?? "",
                        })
                    : undefined
                }
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <Text
                    style={{
                      color: colors.ink,
                      fontFamily: fonts.sansSemiBold,
                      fontSize: 14.5,
                      flex: 1,
                    }}
                  >
                    Row {row.row_number} · {title}
                  </Text>
                  <StatusMarker status={row.status} label={formatEnumLabel(row.status)} />
                </View>

                <Text style={styles.muted}>
                  {[code, client, opposing ? `vs. ${opposing}` : null, court, caseNumber, nextHearing]
                    .filter(Boolean)
                    .join(" · ") || "No additional fields"}
                </Text>

                {hasConflictHold ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <StatusMarker status="warning" label="Conflict hold" />
                  </View>
                ) : null}

                {candidates.length > 0 ? (
                  <View style={{ gap: 2 }}>
                    <Text style={styles.fieldLabel}>Forum matches</Text>
                    {candidates.slice(0, 3).map((cand) => (
                      <Text key={cand.forum_catalog_entry_id} style={styles.label}>
                        {`· ${cand.name} (${cand.lineage})`}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {row.errors.length > 0 ? (
                  <View style={{ gap: 2 }}>
                    {row.errors.map((errText, i) => (
                      <Text
                        key={`${row.row_number}-err-${i}`}
                        style={{ color: colors.danger, fontFamily: fonts.sans, fontSize: 13 }}
                      >
                        • {errText}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {row.created_matter_id && onOpenMatter ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      onOpenMatter({
                        id: row.created_matter_id!,
                        title,
                        matter_code: code ?? "",
                      })
                    }
                  >
                    <Text style={{ color: colors.brand, fontFamily: fonts.sansMedium, fontSize: 13 }}>
                      Open created matter →
                    </Text>
                  </Pressable>
                ) : null}
              </SurfaceCard>
            );
          })}
        </View>
      ) : null}
    </ScreenKeyboardScroll>
  );
}
