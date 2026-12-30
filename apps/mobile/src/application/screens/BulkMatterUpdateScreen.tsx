import React, { useMemo, useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import {
  ActionChip,
  ChamberIcon,
  CounterStrip,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  ScreenKeyboardScroll,
  SectionRule,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatMoneyMinor,
  formatShortDateTime,
  useToast,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, radii, styles } from "../../components/theme";
import {
  buildBulkUpdateOperationCsv,
  pickSpreadsheetDocument,
  saveAndOpenExportFile,
  type MatterBulkUpdateApplyResult,
  type MatterBulkUpdateHistoryRecord,
  type MatterBulkUpdatePreview,
  type MattersBulkLitigantRepository,
  type PickedSpreadsheetFile,
} from "../../domain/matters-bulk-litigant";
import { errorStatus, mutationFailureMessage } from "../../domain/repository";
import { useResource } from "../useResource";

type BulkUpdateTab = "update" | "history";

function formatChangeFieldLabel(field: string): string {
  if (field === "claim_amount_minor") return "Claim amount";
  if (field === "conflict_hold") return "Conflict hold";
  return formatEnumLabel(field);
}

function formatChangeValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "claim_amount_minor" && typeof value === "number") {
    return formatMoneyMinor(value, "INR");
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ") || "—";
  return String(value);
}

export function BulkMatterUpdateScreen({
  repo,
  capabilities,
  onUpdated,
}: {
  repo: MattersBulkLitigantRepository;
  capabilities?: readonly string[];
  onUpdated?: () => void;
}) {
  const toast = useToast();
  const canEdit =
    !capabilities ||
    capabilities.length === 0 ||
    capabilities.includes("matters:edit") ||
    capabilities.includes("matters:write");

  const [tab, setTab] = useState<BulkUpdateTab>("update");
  const [selectedFile, setSelectedFile] = useState<PickedSpreadsheetFile | null>(null);
  const [preview, setPreview] = useState<MatterBulkUpdatePreview | null>(null);
  const [applyResult, setApplyResult] = useState<MatterBulkUpdateApplyResult | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({});
  const [expandedOpId, setExpandedOpId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<
    "template-csv" | "template-xlsx" | "pick" | "preview" | "apply" | "export-history" | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [historyRev, setHistoryRev] = useState(0);

  const history = useResource(
    `bulk-matter-update-history:${historyRev}`,
    (signal) => repo.getMatterBulkUpdateHistory(50, signal),
    canEdit,
  );

  const activeRows = useMemo(
    () => (applyResult ? applyResult.rows : preview ? preview.rows : []),
    [applyResult, preview],
  );

  const conflictHoldRowsCount = useMemo(
    () => activeRows.filter((row) => Object.hasOwn(row.changes, "conflict_hold")).length,
    [activeRows],
  );

  const handleDownloadTemplate = async (format: "csv" | "xlsx") => {
    if (busyAction) return;
    setBusyAction(format === "csv" ? "template-csv" : "template-xlsx");
    setActionError(null);
    try {
      const file = await repo.downloadMatterBulkUpdateTemplate(format);
      await saveAndOpenExportFile(file);
      toast.show(`Opened ${format.toUpperCase()} bulk-update template.`, "success");
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not download bulk-update template.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickFile = async () => {
    if (busyAction) return;
    setBusyAction("pick");
    setActionError(null);
    try {
      const picked = await pickSpreadsheetDocument();
      if (!picked) return;
      setSelectedFile(picked);
      setPreview(null);
      setApplyResult(null);
      setExpandedRows({});
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not select spreadsheet file.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreview = async () => {
    if (!selectedFile || busyAction) return;
    setBusyAction("preview");
    setActionError(null);
    try {
      const res = await repo.previewMatterBulkUpdate({
        uri: selectedFile.uri,
        name: selectedFile.name,
        mimeType: selectedFile.mimeType,
        bytes: selectedFile.bytes,
      });
      setPreview(res);
      setApplyResult(null);
      // Expand changed and invalid rows by default for quick review.
      const defaultExpanded: Record<number, boolean> = {};
      for (const row of res.rows) {
        if (Object.keys(row.changes).length > 0 || row.errors.length > 0) {
          defaultExpanded[row.row_number] = true;
        }
      }
      setExpandedRows(defaultExpanded);
      toast.show(
        `Preview ready: ${res.summary.changed_rows} changed, ${res.summary.invalid_rows} invalid.`,
        res.summary.invalid_rows > 0 ? "warning" : "success",
      );
    } catch (err) {
      const msg = mutationFailureMessage(err, "Could not preview bulk updates.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleApply = async () => {
    if (!selectedFile || !preview || busyAction) return;
    setBusyAction("apply");
    setActionError(null);
    try {
      const applied = await repo.applyMatterBulkUpdate(
        {
          uri: selectedFile.uri,
          name: selectedFile.name,
          mimeType: selectedFile.mimeType,
          bytes: selectedFile.bytes,
        },
        preview.preview_token,
      );
      setApplyResult(applied);
      setPreview(null);
      setHistoryRev((n) => n + 1);
      onUpdated?.();
      toast.show(
        `Updated ${applied.applied_rows} of ${applied.total_rows} row(s); ${applied.skipped_rows} skipped, ${applied.failed_rows} failed.`,
        applied.failed_rows > 0 ? "warning" : "success",
      );
    } catch (err) {
      const status = errorStatus(err);
      setPreview(null);
      setHistoryRev((n) => n + 1);
      const msg =
        status === 409
          ? `${mutationFailureMessage(err, "This preview is stale because one or more matters were updated.")} Run Preview Changes again before applying.`
          : mutationFailureMessage(err, "Could not apply bulk updates.");
      setActionError(msg);
      toast.show(msg, "danger");
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportOperationCsv = async (operation: MatterBulkUpdateHistoryRecord) => {
    if (busyAction) return;
    setBusyAction("export-history");
    try {
      const csv = buildBulkUpdateOperationCsv(operation);
      await saveAndOpenExportFile({
        bytes: new TextEncoder().encode(csv),
        filename: `matter-bulk-update-${operation.id}-results.csv`,
        mimeType: "text/csv",
      });
      toast.show("Opened bulk-update result CSV.", "success");
    } catch (err) {
      toast.show(mutationFailureMessage(err, "Could not export result CSV."), "danger");
    } finally {
      setBusyAction(null);
    }
  };

  if (!canEdit) {
    return (
      <ScreenKeyboardScroll>
        <RegisterHeader
          testID="screen-bulk-matter-update"
          eyebrow="Matters"
          title="Bulk update matters"
          subtitle="Preview and apply changes to existing matters by exact Matter Code."
        />
        <Empty
          icon="lock-closed-outline"
          title="Permission required"
          message="Ask a workspace Owner or Administrator for matter edit access to preview or apply bulk spreadsheet updates."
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
        testID="screen-bulk-matter-update"
        eyebrow="Matters · Spreadsheet Diff"
        title="Bulk update matters"
        subtitle="Update existing matters by exact Matter Code. Blank cells keep current values and rows never create new matters."
      />

      <HorizontalTabStrip<BulkUpdateTab>
        value={tab}
        onChange={(nextTab) => {
          setTab(nextTab);
          setActionError(null);
        }}
        tabs={[
          { value: "update", label: "Upload & Preview", testID: "bulk-update-tab-update" },
          { value: "history", label: "Update History", testID: "bulk-update-tab-history" },
        ]}
      />

      {actionError ? <InlineBanner tone="danger" message={actionError} /> : null}

      {tab === "update" ? (
        <View style={{ gap: 12 }}>
          <SurfaceCard testID="bulk-update-upload-card">
            <SectionRule title="1. Download template" icon="download-outline" />
            <Text style={styles.muted}>
              Maximum 500 data rows and 5 MiB per file. Party edits run an automatic conflict check before activation.
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <ActionChip
                testID="bulk-update-dl-csv"
                label={busyAction === "template-csv" ? "Preparing CSV..." : "CSV template"}
                icon="document-text-outline"
                variant="outline"
                disabled={Boolean(busyAction)}
                onPress={() => void handleDownloadTemplate("csv")}
              />
              <ActionChip
                testID="bulk-update-dl-xlsx"
                label={busyAction === "template-xlsx" ? "Preparing Excel..." : "Excel (XLSX) template"}
                icon="grid-outline"
                variant="outline"
                disabled={Boolean(busyAction)}
                onPress={() => void handleDownloadTemplate("xlsx")}
              />
            </View>

            <SectionRule title="2. Select & preview workbook" icon="cloud-upload-outline" />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <ActionChip
                testID="bulk-update-pick-file"
                label={busyAction === "pick" ? "Opening picker..." : "Choose CSV / XLSX"}
                icon="folder-open-outline"
                variant="secondary"
                disabled={Boolean(busyAction)}
                onPress={() => void handlePickFile()}
              />
              <ActionChip
                testID="bulk-update-preview-btn"
                label={busyAction === "preview" ? "Previewing..." : "Preview Changes"}
                icon="eye-outline"
                variant="primary"
                disabled={!selectedFile || Boolean(busyAction)}
                onPress={() => void handlePreview()}
              />
            </View>
            {selectedFile ? (
              <View
                testID="bulk-update-selected-file"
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

          {preview ? (
            <CounterStrip
              items={[
                { key: "total", label: "Total", value: preview.summary.total_rows },
                { key: "matched", label: "Matched", value: preview.summary.matched_rows },
                { key: "changed", label: "Changed", value: preview.summary.changed_rows, tone: "success" },
                { key: "unchanged", label: "Unchanged", value: preview.summary.unchanged_rows },
                {
                  key: "invalid",
                  label: "Invalid",
                  value: preview.summary.invalid_rows,
                  tone: preview.summary.invalid_rows > 0 ? "danger" : "default",
                },
              ]}
            />
          ) : null}

          {applyResult ? (
            <View style={{ gap: 8 }} testID="bulk-update-final-result">
              <InlineBanner
                tone={applyResult.failed_rows > 0 ? "warning" : "success"}
                title="Bulk update completed"
                message={`Applied ${applyResult.applied_rows} of ${applyResult.total_rows} row(s), ${applyResult.skipped_rows} skipped, ${applyResult.failed_rows} failed.`}
              />
              <CounterStrip
                items={[
                  { key: "total", label: "Total", value: applyResult.total_rows },
                  { key: "applied", label: "Applied", value: applyResult.applied_rows, tone: "success" },
                  { key: "skipped", label: "Skipped", value: applyResult.skipped_rows },
                  {
                    key: "failed",
                    label: "Failed",
                    value: applyResult.failed_rows,
                    tone: applyResult.failed_rows > 0 ? "danger" : "default",
                  },
                ]}
              />
            </View>
          ) : null}

          {conflictHoldRowsCount > 0 ? (
            <InlineBanner
              testID="bulk-update-conflict-hold-banner"
              tone="warning"
              title={`${conflictHoldRowsCount} row${conflictHoldRowsCount === 1 ? "" : "s"} detected potential conflicts`}
              message={
                applyResult
                  ? "Those matters were placed on conflict hold while conflict-free rows updated normally. A Partner, Administrator, or Owner must clear each hold."
                  : "Those matters will be placed on conflict hold when applied, while conflict-free rows update normally."
              }
            />
          ) : null}

          {preview ? (
            <ActionChip
              testID="bulk-update-apply-btn"
              label={
                busyAction === "apply"
                  ? "Applying updates..."
                  : `Apply All Updates (${preview.summary.changed_rows})`
              }
              icon="checkmark-done-outline"
              variant="primary"
              fullWidth
              disabled={
                !selectedFile ||
                preview.summary.changed_rows === 0 ||
                Boolean(busyAction)
              }
              onPress={() => void handleApply()}
            />
          ) : null}

          {activeRows.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionRule
                title={applyResult ? "Applied row results" : "Exact field changes"}
                count={activeRows.length}
                icon="git-compare-outline"
              />
              {activeRows.map((row) => {
                const changeEntries = Object.entries(row.changes);
                const isExpanded = Boolean(expandedRows[row.row_number]);
                const toggleExpand = () =>
                  setExpandedRows((prev) => ({
                    ...prev,
                    [row.row_number]: !prev[row.row_number],
                  }));
                return (
                  <SurfaceCard
                    key={`update-row-${row.row_number}`}
                    testID={`bulk-update-row-${row.row_number}`}
                    accentColor={
                      row.status === "invalid" || row.status === "failed"
                        ? colors.danger
                        : row.status === "changed" || row.status === "applied"
                          ? colors.success
                          : colors.muted
                    }
                  >
                    <Pressable
                      testID={`bulk-update-row-toggle-${row.row_number}`}
                      accessibilityRole="button"
                      onPress={toggleExpand}
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 14.5,
                          }}
                        >
                          Row {row.row_number} · {row.matter_code ?? "Unmatched code"}
                        </Text>
                        <Text style={styles.label}>
                          {row.errors.length > 0
                            ? `${row.errors.length} validation issue(s)`
                            : changeEntries.length > 0
                              ? `${changeEntries.length} field change${changeEntries.length === 1 ? "" : "s"}`
                              : "No changes"}
                        </Text>
                      </View>
                      <StatusMarker status={row.status} label={formatEnumLabel(row.status)} />
                      <ChamberIcon
                        name={isExpanded ? "chevron-up" : "chevron-down"}
                        size={16}
                        color={colors.muted}
                      />
                    </Pressable>

                    {isExpanded ? (
                      <View
                        style={{
                          borderTopWidth: 1,
                          borderTopColor: colors.lineSubtle,
                          paddingTop: 8,
                          gap: 6,
                        }}
                      >
                        {row.errors.map((errText, idx) => (
                          <Text
                            key={`${row.row_number}-err-${idx}`}
                            style={{ color: colors.danger, fontFamily: fonts.sans, fontSize: 13 }}
                          >
                            • {errText}
                          </Text>
                        ))}
                        {changeEntries.map(([field, diff]) => (
                          <View
                            key={`${row.row_number}-${field}`}
                            style={{
                              backgroundColor: colors.surfaceMuted,
                              borderRadius: radii.sm,
                              padding: 8,
                              gap: 2,
                            }}
                          >
                            <Text style={styles.fieldLabel}>
                              {formatChangeFieldLabel(field)}
                            </Text>
                            <Text style={styles.body}>
                              <Text style={styles.muted}>
                                {formatChangeValue(field, diff.old)}
                              </Text>{" "}
                              →{" "}
                              <Text style={{ fontFamily: fonts.sansSemiBold, color: colors.ink }}>
                                {formatChangeValue(field, diff.new)}
                              </Text>
                            </Text>
                          </View>
                        ))}
                        {row.errors.length === 0 && changeEntries.length === 0 ? (
                          <Text style={styles.muted}>
                            All supplied values already match the current matter record.
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </SurfaceCard>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 10 }} testID="bulk-update-history-panel">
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
          ) : history.resource.data.operations.length === 0 ? (
            <Empty
              icon="time-outline"
              title="No bulk updates yet"
              message="Completed bulk-update spreadsheet runs will appear here with per-row audit summaries."
            />
          ) : (
            history.resource.data.operations.map((op) => {
              const expanded = expandedOpId === op.id;
              return (
                <SurfaceCard key={op.id} testID={`bulk-update-history-op-${op.id}`}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setExpandedOpId(expanded ? null : op.id)}
                    style={{ gap: 4 }}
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
                        {op.filename}
                      </Text>
                      <StatusMarker status={op.status} label={formatEnumLabel(op.status)} />
                    </View>
                    <Text style={styles.muted}>
                      {op.applied_rows} updated · {op.skipped_rows} skipped · {op.failed_rows} failed (of {op.total_rows})
                    </Text>
                    <Text style={styles.label}>
                      {[
                        op.uploader_name || op.uploader_email,
                        op.created_at ? formatShortDateTime(op.created_at) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </Pressable>

                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <ActionChip
                      testID={`bulk-update-history-export-${op.id}`}
                      label="Export Result CSV"
                      icon="download-outline"
                      variant="outline"
                      disabled={Boolean(busyAction)}
                      onPress={() => void handleExportOperationCsv(op)}
                    />
                  </View>

                  {expanded && op.rows.length > 0 ? (
                    <View
                      style={{
                        borderTopWidth: 1,
                        borderTopColor: colors.lineSubtle,
                        paddingTop: 8,
                        gap: 6,
                      }}
                    >
                      {op.rows.slice(0, 30).map((row) => (
                        <View
                          key={`${op.id}-row-${row.row_number}`}
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.body}>
                              Row {row.row_number} · {row.matter_code ?? "—"}
                            </Text>
                            {row.changed_fields.length > 0 ? (
                              <Text style={styles.label}>
                                Updated: {row.changed_fields.map(formatChangeFieldLabel).join(", ")}
                              </Text>
                            ) : null}
                            {row.errors.length > 0 ? (
                              <Text style={{ color: colors.danger, fontSize: 12 }}>
                                {row.errors.join("; ")}
                              </Text>
                            ) : null}
                          </View>
                          <StatusMarker status={row.status} label={formatEnumLabel(row.status)} />
                        </View>
                      ))}
                    </View>
                  ) : null}
                </SurfaceCard>
              );
            })
          )}
        </View>
      )}
    </ScreenKeyboardScroll>
  );
}
