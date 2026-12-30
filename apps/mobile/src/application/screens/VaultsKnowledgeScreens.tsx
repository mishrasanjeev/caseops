import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Empty, Fact, ResourceView } from "../../components/Content";
import {
  ActionChip,
  ChamberIcon,
  ConfirmSheet,
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  InlineRecordPicker,
  RecordPickerField,
  RecordPickerSheet,
  RegisterHeader,
  ScreenKeyboardScroll,
  SearchBar,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useDebouncedValue,
  useToast,
} from "../../components/BoundRegister";
import { colors, fonts, radii, styles } from "../../components/theme";
import type { Attachment, Matter } from "../../domain/contracts";
import { meaningfulTextError } from "../../domain/dec22-parity";
import {
  encodeBytesBase64,
  type CellReviewStatus,
  type CorporatePrecedentDetail,
  type FirmClause,
  type LegalIntelVaultsRepository,
  type PlaybookPartyStance,
  type PlaybookRedlineResult,
  type VaultAskAnswer,
  type VaultDocument,
  type VaultDocumentDetail,
  type VaultExtractionCell,
  type VaultRecord,
  type VaultReviewTableMatrix,
} from "../../domain/legal-intel-vaults";
import { mutationFailureMessage, type Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { pickBoundedDocumentBytes } from "../../files/native";
import type { RequestBytes } from "../../viewer/contracts";
import { useResource } from "../useResource";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function pctLabel(ratio: number): string {
  const pct = ratio <= 1 ? ratio * 100 : ratio;
  return `${Math.round(pct)}%`;
}

const MAX_VAULT_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_DOCX_REDLINE_BYTES = 15 * 1024 * 1024;

type MatterPickerRef = { id: string; title: string; subtitle?: string };

async function loadMatterPickerOptions(
  repository: Repository | undefined,
  query: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  if (!repository) return { items: [], nextCursor: null };
  const page = await repository.matters(query, cursor, signal);
  return {
    items: page.matters.map((m: Matter) => ({
      id: m.id,
      title: m.title,
      subtitle: [m.matter_code, m.client_name, m.court_name]
        .filter(Boolean)
        .join(" · "),
      badgeStatus: m.status,
      data: m,
    })),
    nextCursor: page.next_cursor,
  };
}

// ---------------------------------------------------------------------------
// 1. Vaults & AI Review Tables Screen
// ---------------------------------------------------------------------------

const VAULT_PRACTICES = [
  { value: "corporate_ma", label: "M&A / Due Diligence" },
  { value: "commercial", label: "Commercial" },
  { value: "litigation", label: "Litigation" },
  { value: "banking", label: "Banking & Finance" },
  { value: "ip", label: "IP Portfolio" },
];

type VaultRiskFilter = "all" | "high" | "medium" | "low";

function matchesVaultRiskFilter(
  riskLevel: string | null | undefined,
  filter: VaultRiskFilter,
): boolean {
  if (filter === "all") return true;
  const normalized = (riskLevel ?? "").trim().toLowerCase();
  if (filter === "high") return normalized === "high" || normalized === "critical";
  return normalized === filter;
}

export function VaultsScreen({
  repo,
  repository,
  requestBytes,
  onOpenMatter,
  capabilities,
  backHandler,
  initialVaultId,
  splitMode = false,
}: {
  repo: LegalIntelVaultsRepository;
  repository?: Repository;
  parity?: WorkspaceParityRepository;
  legalIntel?: LegalIntelVaultsRepository;
  requestBytes?: RequestBytes;
  onOpenMatter?: (matterId: string) => void;
  capabilities?: string[];
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
  initialVaultId?: string;
  splitMode?: boolean;
}) {
  const toast = useToast();
  const canWrite = Boolean(
    capabilities?.some(
      (cap) =>
        cap === "contracts:edit" ||
        cap === "contracts:create" ||
        cap === "documents:upload" ||
        cap === "matters:write" ||
        cap === "vaults:write",
    ),
  );

  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const [selectedVaultId, setSelectedVaultId] = useState<string | null>(
    initialVaultId ?? null,
  );
  const [detailTab, setDetailTab] = useState<"documents" | "tables" | "ask">(
    "documents",
  );
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [riskFilter, setRiskFilter] = useState<VaultRiskFilter>("all");

  // Create vault form
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPractice, setNewPractice] = useState("corporate_ma");
  const [newDesc, setNewDesc] = useState("");
  const [newLinkedMatter, setNewLinkedMatter] =
    useState<MatterPickerRef | null>(null);
  const [createMatterPickerOpen, setCreateMatterPickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [vaultFormError, setVaultFormError] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingVault, setDeletingVault] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Vault upload & import from matter state
  const [uploadingVaultFile, setUploadingVaultFile] = useState(false);
  const [importSheetOpen, setImportSheetOpen] = useState(false);
  const [importStep, setImportStep] = useState<"matter" | "attachment">(
    "matter",
  );
  const [importMatter, setImportMatter] = useState<MatterPickerRef | null>(
    null,
  );
  const [importingMatterFile, setImportingMatterFile] = useState(false);

  // Create review table form
  const [showCreateTable, setShowCreateTable] = useState(false);
  const [tableName, setTableName] = useState("");
  const [templateKey, setTemplateKey] = useState<string>("");
  const [busyTable, setBusyTable] = useState(false);

  // Matrix override after run/patch
  const [matrixOverride, setMatrixOverride] =
    useState<VaultReviewTableMatrix | null>(null);
  const [patchingCellId, setPatchingCellId] = useState<string | null>(null);

  // Ask Vault state
  const [askQuestion, setAskQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [askAnswer, setAskAnswer] = useState<VaultAskAnswer | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const askEpochRef = useRef(0);

  const vaultsRes = useResource("vaults-list", (signal) =>
    repo.listVaults(signal),
  );
  const templatesRes = useResource(
    "vault-templates",
    (signal) => repo.listVaultTemplates(signal),
    showCreateTable,
  );
  const detailRes = useResource(
    `vault-detail-${selectedVaultId ?? "none"}`,
    (signal) => repo.vaultDetail(selectedVaultId!, signal),
    Boolean(selectedVaultId),
  );
  const docRes = useResource(
    `vault-doc-${selectedVaultId ?? "none"}-${selectedDocId ?? "none"}`,
    (signal) => repo.vaultDocument(selectedVaultId!, selectedDocId!, signal),
    Boolean(selectedVaultId && selectedDocId),
  );
  const matrixRes = useResource(
    `vault-matrix-${selectedVaultId ?? "none"}-${selectedTableId ?? "none"}`,
    (signal) =>
      repo.reviewTableMatrix(selectedVaultId!, selectedTableId!, signal),
    Boolean(selectedVaultId && selectedTableId),
  );

  useEffect(() => {
    if (initialVaultId) {
      setSelectedVaultId(initialVaultId);
    }
  }, [initialVaultId]);

  useEffect(() => {
    askEpochRef.current += 1;
    setAskAnswer(null);
    setAskError(null);
    setAskQuestion("");
    setShowCreateTable(false);
    setDeleteConfirmOpen(false);
    setDeleteError(null);
    setImportSheetOpen(false);
    setImportStep("matter");
    setImportMatter(null);
  }, [selectedVaultId]);

  useEffect(() => {
    setMatrixOverride(null);
    setRiskFilter("all");
  }, [selectedVaultId, selectedTableId]);

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (selectedDocId) {
        setSelectedDocId(null);
        return true;
      }
      if (selectedTableId) {
        setSelectedTableId(null);
        return true;
      }
      if (selectedVaultId) {
        setSelectedVaultId(null);
        setAskAnswer(null);
        setAskError(null);
        setAskQuestion("");
        setShowCreateTable(false);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, selectedVaultId, selectedDocId, selectedTableId]);

  const filteredVaults = useMemo(() => {
    if (vaultsRes.resource.state !== "ready") return [];
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return vaultsRes.resource.data;
    return vaultsRes.resource.data.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.vault_code.toLowerCase().includes(q) ||
        v.practice_type.toLowerCase().includes(q) ||
        (v.linked_matter_title ?? "").toLowerCase().includes(q),
    );
  }, [vaultsRes.resource, debouncedQuery]);

  const citationCountByDocId = useMemo(() => {
    const map = new Map<string, number>();
    if (askAnswer?.citations) {
      for (const cit of askAnswer.citations) {
        if (cit.document_id) {
          map.set(cit.document_id, (map.get(cit.document_id) ?? 0) + 1);
        }
      }
    }
    return map;
  }, [askAnswer]);

  const activeMatrix: VaultReviewTableMatrix | null =
    matrixOverride ??
    (matrixRes.resource.state === "ready" ? matrixRes.resource.data : null);

  async function handleCreateVault() {
    if (creating) return;
    const nameErr = meaningfulTextError(newName, "Vault name", 3);
    if (nameErr) {
      setVaultFormError(nameErr);
      return;
    }
    if (newDesc.trim()) {
      const descErr = meaningfulTextError(newDesc, "Vault description", 3, true);
      if (descErr) {
        setVaultFormError(descErr);
        return;
      }
    }
    setVaultFormError(null);
    setCreating(true);
    try {
      const created = await repo.createVault({
        name: newName.trim(),
        practice_type: newPractice,
        description: newDesc.trim() || null,
        linked_matter_id: newLinkedMatter?.id ?? null,
      });
      setNewName("");
      setNewDesc("");
      setNewLinkedMatter(null);
      setVaultFormError(null);
      setShowCreate(false);
      vaultsRes.reload();
      setSelectedVaultId(created.id);
      toast.show("Vault created", "success");
    } catch (error) {
      const msg = mutationFailureMessage(error, "Could not create vault.");
      setVaultFormError(msg);
      toast.show(msg, "danger");
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteVault() {
    if (!selectedVaultId || deletingVault) return;
    setDeletingVault(true);
    setDeleteError(null);
    try {
      const res = await repo.deleteVault(selectedVaultId);
      setDeleteConfirmOpen(false);
      setDeleteError(null);
      setSelectedVaultId(null);
      setSelectedDocId(null);
      setSelectedTableId(null);
      setAskAnswer(null);
      setAskError(null);
      setAskQuestion("");
      setShowCreateTable(false);
      vaultsRes.reload();
      toast.show(
        `Vault "${res.vault_name}" deleted. Linked matter preserved.`,
        "success",
      );
    } catch (error) {
      const msg = mutationFailureMessage(error, "Could not delete vault.");
      setDeleteError(msg);
      toast.show(msg, "danger");
    } finally {
      setDeletingVault(false);
    }
  }

  async function handleUploadLocalFile() {
    if (!selectedVaultId || uploadingVaultFile || importingMatterFile) return;
    setUploadingVaultFile(true);
    try {
      const picked = await pickBoundedDocumentBytes({
        maxBytes: MAX_VAULT_UPLOAD_BYTES,
      });
      if (!picked) return;
      try {
        const res = await repo.uploadVaultFiles(selectedVaultId, [
          {
            name: picked.name,
            mimeType: picked.mimeType,
            bytes: picked.bytes,
          },
        ]);
        detailRes.reload();
        vaultsRes.reload();
        if (res.rejected.length > 0 && res.uploaded.length === 0) {
          const reason = res.rejected[0]?.reason?.trim();
          toast.show(
            reason
              ? `Rejected ${picked.name}: ${reason}`
              : `Could not upload ${picked.name} to vault.`,
            "danger",
          );
        } else if (res.uploaded.length > 0) {
          toast.show(`Uploaded ${picked.name} to vault`, "success");
        } else {
          toast.show(`${picked.name} already indexed in vault`, "info");
        }
      } finally {
        picked.bytes.fill(0);
      }
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not upload file to vault."),
        "danger",
      );
    } finally {
      setUploadingVaultFile(false);
    }
  }

  async function handleImportMatterAttachment(
    matterId: string,
    attachment: Attachment,
  ) {
    if (!selectedVaultId || !requestBytes || importingMatterFile) return;
    setImportingMatterFile(true);
    try {
      const fetched = await requestBytes(
        `/api/matters/${encodeURIComponent(matterId)}/attachments/${encodeURIComponent(attachment.id)}/download`,
        { maxBytes: MAX_VAULT_UPLOAD_BYTES },
      );
      try {
        const filename = attachment.filename?.trim() || "matter-document.pdf";
        const res = await repo.uploadVaultFiles(selectedVaultId, [
          {
            name: filename,
            mimeType: fetched.contentType || "application/octet-stream",
            bytes: fetched.bytes,
          },
        ]);
        detailRes.reload();
        vaultsRes.reload();
        if (res.rejected.length > 0 && res.uploaded.length === 0) {
          const reason = res.rejected[0]?.reason?.trim();
          toast.show(
            reason
              ? `Rejected ${filename}: ${reason}`
              : `Could not import ${filename} into vault.`,
            "danger",
          );
        } else if (res.uploaded.length > 0) {
          toast.show(`Imported ${filename} into vault`, "success");
        } else {
          toast.show(`${filename} already indexed in vault`, "info");
        }
      } finally {
        fetched.bytes.fill(0);
      }
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not import matter file into vault."),
        "danger",
      );
    } finally {
      setImportingMatterFile(false);
    }
  }

  async function handleCreateTable() {
    if (!selectedVaultId || !tableName.trim() || busyTable) return;
    setBusyTable(true);
    try {
      const created = await repo.createReviewTable(selectedVaultId, {
        name: tableName.trim(),
        template_key: templateKey || null,
        auto_run: true,
      });
      setTableName("");
      setShowCreateTable(false);
      detailRes.reload();
      setSelectedTableId(created.table.id);
      setMatrixOverride(created);
      toast.show("Review table created", "success");
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not create review table."),
        "danger",
      );
    } finally {
      setBusyTable(false);
    }
  }

  async function handleRunTable() {
    if (!selectedVaultId || !selectedTableId || busyTable) return;
    setBusyTable(true);
    try {
      const refreshed = await repo.runReviewTable(
        selectedVaultId,
        selectedTableId,
      );
      setMatrixOverride(refreshed);
      detailRes.reload();
      toast.show("Extraction run completed", "success");
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not run table extraction."),
        "danger",
      );
    } finally {
      setBusyTable(false);
    }
  }

  async function handleCellStatus(
    cell: VaultExtractionCell,
    nextStatus: CellReviewStatus,
  ) {
    if (!selectedVaultId || patchingCellId) return;
    setPatchingCellId(cell.id);
    try {
      const updated = await repo.updateCellReview(selectedVaultId, cell.id, {
        review_status: nextStatus,
      });
      if (activeMatrix) {
        const nextCells = activeMatrix.cells.map((c) =>
          c.id === updated.id ? updated : c,
        );
        const approved = nextCells.filter(
          (c) => c.review_status === "approved",
        ).length;
        const flagged = nextCells.filter(
          (c) => c.review_status === "flagged",
        ).length;
        const pending = nextCells.filter(
          (c) => c.review_status === "pending",
        ).length;
        setMatrixOverride({
          ...activeMatrix,
          cells: nextCells,
          summary_stats: {
            ...activeMatrix.summary_stats,
            approved_cells: approved,
            flagged_cells: flagged,
            pending_cells: pending,
          },
        });
      }
      toast.show(
        nextStatus === "approved" ? "Cell approved" : "Cell flagged for review",
        "success",
      );
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not update cell status."),
        "danger",
      );
    } finally {
      setPatchingCellId(null);
    }
  }

  async function handleAskVault() {
    if (!selectedVaultId || !askQuestion.trim() || asking) return;
    const epoch = ++askEpochRef.current;
    setAsking(true);
    setAskError(null);
    try {
      const res = await repo.askVault(selectedVaultId, askQuestion.trim());
      if (askEpochRef.current !== epoch) return;
      setAskAnswer(res);
    } catch (error) {
      if (askEpochRef.current !== epoch) return;
      setAskError(
        mutationFailureMessage(error, "Could not query vault documents."),
      );
    } finally {
      setAsking(false);
    }
  }

  const renderDocReader = () => (
    <ScreenKeyboardScroll>
      <ActionChip
        label="Back to Vault"
        icon="chevron-back"
        variant="outline"
        onPress={() => setSelectedDocId(null)}
      />
      <ResourceView resource={docRes.resource} reload={docRes.reload}>
        {(doc: VaultDocumentDetail) => (
          <View style={{ gap: 14 }}>
            <RegisterHeader
              testID="screen-vault-document"
              eyebrow={doc.folder_path}
              title={doc.filename}
              subtitle={`${doc.page_count} page${doc.page_count === 1 ? "" : "s"} · ${formatBytes(doc.byte_size)}${doc.doc_classification ? ` · ${formatEnumLabel(doc.doc_classification)}` : ""}`}
            />
            {doc.pages.length > 0 ? (
              doc.pages.map((p) => (
                <SurfaceCard key={p.page_number}>
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: fonts.sansMedium,
                        fontVariant: ["tabular-nums"],
                        fontSize: 12,
                        color: colors.brand,
                        flexShrink: 0,
                      }}
                    >
                      Page {p.page_number}
                    </Text>
                    {p.headings.length > 0 ? (
                      <Text
                        numberOfLines={1}
                        style={[styles.label, { flex: 1, minWidth: 0, textAlign: "right" }]}
                      >
                        {p.headings[0]}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={styles.body}>
                    {p.text.trim() || "No extracted text on this page."}
                  </Text>
                </SurfaceCard>
              ))
            ) : (
              <SurfaceCard>
                <Text style={styles.body}>
                  {doc.extracted_text.trim() ||
                    "No extracted text is available for this document yet."}
                </Text>
              </SurfaceCard>
            )}
          </View>
        )}
      </ResourceView>
    </ScreenKeyboardScroll>
  );

  const renderMatrixView = () => {
    const colMap = activeMatrix
      ? new Map(activeMatrix.table.columns.map((c) => [c.key, c.label]))
      : new Map<string, string>();
    const docMap = activeMatrix
      ? new Map(activeMatrix.documents.map((d) => [d.id, d.filename]))
      : new Map<string, string>();
    const allCells = activeMatrix ? activeMatrix.cells : [];
    const filteredCells = allCells.filter((cell) =>
      matchesVaultRiskFilter(cell.risk_level, riskFilter),
    );
    const highCount = allCells.filter((c) =>
      matchesVaultRiskFilter(c.risk_level, "high"),
    ).length;
    const mediumCount = allCells.filter((c) =>
      matchesVaultRiskFilter(c.risk_level, "medium"),
    ).length;
    const lowCount = allCells.filter((c) =>
      matchesVaultRiskFilter(c.risk_level, "low"),
    ).length;

    return (
      <FlatList<VaultExtractionCell>
        testID="vault-matrix-list"
        data={activeMatrix ? filteredCells : []}
        keyExtractor={(cell) => cell.id}
        initialNumToRender={12}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <ActionChip
                label="Back to Vault"
                icon="chevron-back"
                variant="outline"
                onPress={() => setSelectedTableId(null)}
              />
              {canWrite ? (
                <ActionChip
                  label={busyTable ? "Running..." : "Run Extraction"}
                  icon="refresh-outline"
                  variant="primary"
                  disabled={busyTable}
                  onPress={handleRunTable}
                />
              ) : null}
            </View>
            {activeMatrix ? (
              <>
                <RegisterHeader
                  testID="screen-vault-matrix"
                  eyebrow="AI Review Table"
                  title={activeMatrix.table.name}
                  subtitle={`${activeMatrix.table.columns.length} columns · ${activeMatrix.documents.length} documents`}
                />
                <CounterStrip
                  items={[
                    {
                      key: "populated",
                      label: "Populated",
                      value: activeMatrix.summary_stats.populated_cells,
                    },
                    {
                      key: "approved",
                      label: "Approved",
                      value: activeMatrix.summary_stats.approved_cells,
                      tone: "success",
                    },
                    {
                      key: "flagged",
                      label: "Flagged",
                      value: activeMatrix.summary_stats.flagged_cells,
                      tone: "warning",
                    },
                    {
                      key: "high-risk",
                      label: "High Risk",
                      value: activeMatrix.summary_stats.high_risk_cells,
                      tone: "danger",
                    },
                  ]}
                />
                <FilterChipRow
                  testID="vault-risk-filter"
                  accessibilityLabel="Filter matrix cells by diligence risk"
                  value={riskFilter}
                  onChange={setRiskFilter}
                  options={[
                    {
                      value: "all",
                      label: "All",
                      count: allCells.length,
                      testID: "vault-risk-filter-all",
                    },
                    {
                      value: "high",
                      label: "High",
                      count: highCount,
                      testID: "vault-risk-filter-high",
                    },
                    {
                      value: "medium",
                      label: "Medium",
                      count: mediumCount,
                      testID: "vault-risk-filter-medium",
                    },
                    {
                      value: "low",
                      label: "Low",
                      count: lowCount,
                      testID: "vault-risk-filter-low",
                    },
                  ]}
                />
              </>
            ) : null}
          </View>
        }
        renderItem={({ item: cell }) => {
          const isHighRisk =
            (cell.risk_level ?? "").toLowerCase() === "high" ||
            (cell.risk_level ?? "").toLowerCase() === "critical";
          return (
            <SurfaceCard
              testID={`vault-cell-${cell.id}`}
              accentColor={
                isHighRisk
                  ? colors.danger
                  : cell.review_status === "approved"
                    ? colors.success
                    : cell.review_status === "flagged"
                      ? colors.warning
                      : undefined
              }
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: colors.ink,
                    fontFamily: fonts.sansSemiBold,
                    fontSize: 14,
                  }}
                >
                  {colMap.get(cell.column_key) ??
                    formatEnumLabel(cell.column_key)}
                </Text>
                <StatusMarker status={cell.review_status} />
              </View>
              <Text style={[styles.label, { color: colors.brand }]}>
                {docMap.get(cell.vault_document_id) ?? "Document"}
                {cell.page_number ? ` · p. ${cell.page_number}` : ""}
                {cell.section_heading ? ` · ${cell.section_heading}` : ""}
              </Text>
              <Text style={styles.body}>
                {cell.extracted_value ?? "Not detected in document"}
              </Text>
              {cell.verbatim_quote ? (
                <View
                  style={{
                    borderLeftWidth: 1,
                    borderLeftColor: colors.rule,
                    paddingLeft: 10,
                    paddingVertical: 4,
                    backgroundColor: colors.surfaceMuted,
                    borderRadius: radii.sm,
                  }}
                >
                  <Text
                    style={[
                      styles.muted,
                      { fontSize: 13 },
                    ]}
                  >
                    “{cell.verbatim_quote}”
                  </Text>
                </View>
              ) : null}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <Text style={[styles.mono, { fontSize: 12 }]}>
                  Confidence {pctLabel(cell.confidence)}
                  {cell.risk_level
                    ? ` · Risk: ${formatEnumLabel(cell.risk_level)}`
                    : ""}
                </Text>
                {canWrite ? (
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <ActionChip
                      label="Approve"
                      icon="checkmark-outline"
                      variant={
                        cell.review_status === "approved"
                          ? "selected"
                          : "outline"
                      }
                      disabled={patchingCellId === cell.id}
                      onPress={() => handleCellStatus(cell, "approved")}
                    />
                    <ActionChip
                      label="Flag"
                      icon="warning-outline"
                      variant={
                        cell.review_status === "flagged"
                          ? "dangerSolid"
                          : "danger"
                      }
                      disabled={patchingCellId === cell.id}
                      onPress={() => handleCellStatus(cell, "flagged")}
                    />
                  </View>
                ) : null}
              </View>
            </SurfaceCard>
          );
        }}
        ListEmptyComponent={
          !activeMatrix ? (
            <ResourceView
              resource={matrixRes.resource}
              reload={matrixRes.reload}
            >
              {() => null}
            </ResourceView>
          ) : allCells.length === 0 ? (
            <Empty
              title="No extracted cells yet"
              message="Run extraction after uploading documents to populate this review matrix."
            />
          ) : (
            <Empty
              title={`No ${formatEnumLabel(riskFilter)} risk cells`}
              message="Select another risk chip or choose All to view every extracted finding."
            />
          )
        }
      />
    );
  };

  const renderVaultDetailPane = () => {
    const readyDetail =
      detailRes.resource.state === "ready" ? detailRes.resource.data : null;

    const detailHeader = (
      <View style={{ gap: 14 }}>
        {!splitMode ? (
          <ActionChip
            label="All Vaults"
            icon="chevron-back"
            variant="outline"
            onPress={() => {
              setSelectedVaultId(null);
              setAskAnswer(null);
              setAskError(null);
            }}
          />
        ) : null}
        {readyDetail ? (
          <>
            <RegisterHeader
              testID="screen-vault-detail"
              eyebrow={`${readyDetail.vault.vault_code} · ${formatEnumLabel(readyDetail.vault.practice_type)}`}
              title={readyDetail.vault.name}
              subtitle={
                readyDetail.vault.description ??
                `${readyDetail.documents.length} document${readyDetail.documents.length === 1 ? "" : "s"} · ${readyDetail.review_tables.length} review table${readyDetail.review_tables.length === 1 ? "" : "s"}`
              }
            />
            <View style={styles.row}>
              {readyDetail.vault.linked_matter_id ? (
                <>
                  <StatusMarker
                    status="info"
                    label={
                      readyDetail.vault.linked_matter_code
                        ? `Matter ${readyDetail.vault.linked_matter_code}`
                        : "Linked Matter"
                    }
                  />
                  {onOpenMatter ? (
                    <ActionChip
                      label="Open Matter"
                      icon="briefcase-outline"
                      variant="outline"
                      onPress={() =>
                        onOpenMatter(readyDetail.vault.linked_matter_id!)
                      }
                    />
                  ) : null}
                </>
              ) : null}
              {readyDetail.vault.can_delete ? (
                <ActionChip
                  testID="vault-delete-btn"
                  label="Delete Vault"
                  icon="trash-outline"
                  variant="danger"
                  disabled={deletingVault}
                  onPress={() => {
                    setDeleteError(null);
                    setDeleteConfirmOpen(true);
                  }}
                />
              ) : null}
            </View>
            <ConfirmSheet
              testID="vault-delete-confirm"
              visible={deleteConfirmOpen}
              title={`Delete vault "${readyDetail.vault.name}"?`}
              message={
                readyDetail.vault.linked_matter_id
                  ? "This archives the diligence vault and detaches external share links. The linked Matter and audit history will remain untouched."
                  : "This archives the diligence vault and removes it from your active workspace list. Audit history will be preserved."
              }
              confirmLabel="Delete Vault"
              destructive
              busy={deletingVault}
              error={deleteError}
              onCancel={() => {
                if (!deletingVault) {
                  setDeleteConfirmOpen(false);
                  setDeleteError(null);
                }
              }}
              onConfirm={() => void handleDeleteVault()}
            />
            <HorizontalTabStrip
              value={detailTab}
              onChange={setDetailTab}
              tabs={[
                {
                  value: "documents",
                  label: "Documents",
                  count: readyDetail.documents.length,
                  testID: "vault-tab-documents",
                },
                {
                  value: "tables",
                  label: "Review Tables",
                  count: readyDetail.review_tables.length,
                  testID: "vault-tab-tables",
                },
                {
                  value: "ask",
                  label: "Ask Vault",
                  testID: "vault-tab-ask",
                },
              ]}
            />
          </>
        ) : null}
      </View>
    );

    return (
      <View style={{ flex: 1 }}>
        {detailTab === "documents" ? (
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <FlatList<VaultDocument>
              testID="vault-documents-list"
              data={readyDetail ? readyDetail.documents : []}
              keyExtractor={(doc) => doc.id}
              initialNumToRender={12}
              windowSize={7}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.content}
              ListHeaderComponent={
                <View style={{ gap: 12 }}>
                  {detailHeader}
                  {readyDetail && canWrite ? (
                    <View style={styles.row}>
                      <ActionChip
                        testID="vault-upload-file"
                        label={
                          uploadingVaultFile ? "Uploading…" : "Upload file"
                        }
                        icon="cloud-upload-outline"
                        variant="primary"
                        disabled={uploadingVaultFile || importingMatterFile}
                        onPress={() => void handleUploadLocalFile()}
                      />
                      {repository && requestBytes ? (
                        <ActionChip
                          testID="vault-import-matter-file"
                          label={
                            importingMatterFile
                              ? "Importing…"
                              : "Import Matter file"
                          }
                          icon="folder-open-outline"
                          variant="secondary"
                          disabled={uploadingVaultFile || importingMatterFile}
                          onPress={() => {
                            setImportMatter(null);
                            setImportStep("matter");
                            setImportSheetOpen(true);
                          }}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              }
              renderItem={({ item: doc }) => {
                const citationCount = citationCountByDocId.get(doc.id) ?? 0;
                return (
                  <SurfaceCard
                    onPress={() => setSelectedDocId(doc.id)}
                    testID={`vault-doc-${doc.id}`}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          flex: 1,
                          minWidth: 0,
                          color: colors.ink,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 15,
                        }}
                      >
                        {doc.filename}
                      </Text>
                      <StatusMarker status={doc.processing_status} />
                    </View>
                    <View style={[styles.row, { gap: 6 }]}>
                      {doc.page_count > 0 ? (
                        <StatusMarker
                          testID={`vault-doc-pages-${doc.id}`}
                          status="info"
                          label={
                            doc.page_count === 1
                              ? "1 page"
                              : `${doc.page_count} pages`
                          }
                        />
                      ) : null}
                      {citationCount > 0 ? (
                        <StatusMarker
                          testID={`vault-doc-citations-${doc.id}`}
                          status="verified"
                          label={`${citationCount} ${citationCount === 1 ? "citation" : "citations"}`}
                        />
                      ) : null}
                      {doc.doc_classification ? (
                        <StatusMarker
                          status="neutral"
                          label={formatEnumLabel(doc.doc_classification)}
                        />
                      ) : null}
                    </View>
                    <Text style={styles.label}>
                      {doc.folder_path} · {formatBytes(doc.byte_size)}
                    </Text>
                  </SurfaceCard>
                );
              }}
              ListEmptyComponent={
                !readyDetail ? (
                  <ResourceView
                    resource={detailRes.resource}
                    reload={detailRes.reload}
                  >
                    {() => null}
                  </ResourceView>
                ) : (
                  <Empty
                    title="No documents in this vault"
                    message="Upload local files or import matter attachments to index and query them here."
                  />
                )
              }
            />
          </KeyboardAvoidingView>
        ) : (
          <ScreenKeyboardScroll>
            {detailHeader}
            <ResourceView
              resource={detailRes.resource}
              reload={detailRes.reload}
            >
              {(detail) => (
                <View style={{ gap: 14 }}>
                  {detailTab === "tables" ? (
                    <View style={{ gap: 12 }}>
                      {canWrite ? (
                        <ActionChip
                          label={
                            showCreateTable ? "Cancel" : "New Review Table"
                          }
                          icon={
                            showCreateTable ? "close-outline" : "add-outline"
                          }
                          variant={showCreateTable ? "outline" : "primary"}
                          onPress={() => setShowCreateTable((v) => !v)}
                        />
                      ) : null}
                      {showCreateTable ? (
                        <SurfaceCard>
                          <SectionRule
                            title="Create AI Review Table"
                            icon="grid-outline"
                          />
                          <FocusedInput
                            label="Table Name"
                            value={tableName}
                            onChangeText={setTableName}
                            placeholder="e.g. Series B Due Diligence Matrix"
                          />
                          {templatesRes.resource.state === "ready" &&
                          templatesRes.resource.data.length > 0 ? (
                            <View style={{ gap: 6 }}>
                              <Text style={styles.fieldLabel}>Template</Text>
                              <FilterChipRow
                                value={templateKey}
                                onChange={setTemplateKey}
                                options={[
                                  { value: "", label: "Custom" },
                                  ...templatesRes.resource.data.map((t) => ({
                                    value: t.template_key,
                                    label: t.name,
                                  })),
                                ]}
                              />
                            </View>
                          ) : null}
                          <ActionChip
                            label={
                              busyTable
                                ? "Creating & Running..."
                                : "Create & Run Extraction"
                            }
                            icon="sparkles-outline"
                            variant="primary"
                            fullWidth
                            disabled={!tableName.trim() || busyTable}
                            onPress={handleCreateTable}
                          />
                        </SurfaceCard>
                      ) : null}

                      {detail.review_tables.length === 0 ? (
                        <Empty
                          title="No review tables yet"
                          message="Create an extraction matrix from an M&A, Commercial, or Litigation template."
                        />
                      ) : (
                        detail.review_tables.map((t) => (
                          <SurfaceCard
                            key={t.id}
                            onPress={() => setSelectedTableId(t.id)}
                            testID={`vault-table-${t.id}`}
                          >
                            <View
                              style={{
                                flexDirection: "row",
                                justifyContent: "space-between",
                                alignItems: "center",
                                flexWrap: "wrap",
                                gap: 8,
                              }}
                            >
                              <Text
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  color: colors.ink,
                                  fontFamily: fonts.sansSemiBold,
                                  fontSize: 15,
                                }}
                              >
                                {t.name}
                              </Text>
                              <StatusMarker status={t.last_run_status} />
                            </View>
                            <Text style={styles.label}>
                              {t.columns.length} column
                              {t.columns.length === 1 ? "" : "s"}
                              {t.last_run_at
                                ? ` · Last run ${formatShortDate(t.last_run_at)}`
                                : ""}
                            </Text>
                          </SurfaceCard>
                        ))
                      )}
                    </View>
                  ) : null}

                  {detailTab === "ask" ? (
                    <View style={{ gap: 12 }}>
                      <SurfaceCard>
                        <SectionRule
                          title="Ask Across Vault Documents"
                          icon="chatbubbles-outline"
                        />
                        <FocusedInput
                          label="Question"
                          value={askQuestion}
                          onChangeText={setAskQuestion}
                          placeholder="e.g. Which agreements have change-of-control consent triggers?"
                          multiline
                          numberOfLines={3}
                          testID="vault-ask-input"
                        />
                        <ActionChip
                          label={asking ? "Searching Vault..." : "Ask Vault"}
                          icon="sparkles-outline"
                          variant="primary"
                          fullWidth
                          disabled={!askQuestion.trim() || asking}
                          onPress={handleAskVault}
                          testID="vault-ask-submit"
                        />
                      </SurfaceCard>
                      {askError ? (
                        <InlineBanner tone="danger" message={askError} />
                      ) : null}
                      {askAnswer ? (
                        <SurfaceCard accentColor={colors.brand}>
                          <Text style={styles.label}>
                            Scanned {askAnswer.searched_document_count} doc
                            {askAnswer.searched_document_count === 1 ? "" : "s"}{" "}
                            · {askAnswer.citations.length} citation
                            {askAnswer.citations.length === 1 ? "" : "s"}
                          </Text>
                          <Text style={styles.body}>{askAnswer.answer}</Text>
                          {askAnswer.citations.length > 0 ? (
                            <View style={{ gap: 8, marginTop: 4 }}>
                              <SectionRule
                                title="Verbatim Citations"
                                icon="bookmark-outline"
                              />
                              {askAnswer.citations.map((cit, idx) => (
                                <Pressable
                                  key={`${cit.document_id}-${idx}`}
                                  onPress={() =>
                                    cit.document_id
                                      ? setSelectedDocId(cit.document_id)
                                      : undefined
                                  }
                                  style={{
                                    borderWidth: 1,
                                    borderColor: colors.line,
                                    borderRadius: radii.md,
                                    padding: 10,
                                    backgroundColor: colors.surfaceMuted,
                                    gap: 4,
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: colors.brand,
                                      fontFamily: fonts.sansSemiBold,
                                      fontSize: 13,
                                    }}
                                  >
                                    [{cit.citation_tag}] {cit.filename} · p.{" "}
                                    {cit.page_number}
                                  </Text>
                                  <Text style={[styles.muted, { fontSize: 13 }]}>
                                    “{cit.verbatim_quote}”
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          ) : null}
                        </SurfaceCard>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              )}
            </ResourceView>
          </ScreenKeyboardScroll>
        )}

        <SheetModal
          testID="vault-import-sheet"
          visible={importSheetOpen}
          title={
            importStep === "attachment" && importMatter
              ? `Files in ${importMatter.title}`
              : "Import From Matter"
          }
          subtitle={
            importStep === "attachment"
              ? "Downloads authorized bytes (max 25 MiB) and indexes into vault"
              : "Choose a matter to inspect its uploaded attachments"
          }
          closeDisabled={importingMatterFile}
          onClose={() => {
            if (!importingMatterFile) {
              setImportSheetOpen(false);
              setImportStep("matter");
            }
          }}
        >
          {importStep === "matter" ? (
            <InlineRecordPicker<Matter>
              testID="vault-import-matter-picker"
              title="Import From Matter"
              searchPlaceholder="Search matters by title, code, or CNR…"
              loadPage={(q, cursor, signal) =>
                loadMatterPickerOptions(repository, q, cursor, signal)
              }
              onSelect={(opt) => {
                setImportMatter({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                });
                setImportStep("attachment");
              }}
              onBack={() => {
                setImportSheetOpen(false);
                setImportStep("matter");
              }}
              onClose={() => {}}
            />
          ) : (
            <InlineRecordPicker<Attachment>
              key={`att-${importMatter?.id ?? "none"}`}
              testID="vault-import-attachment-picker"
              title={
                importMatter
                  ? `Files in ${importMatter.title}`
                  : "Select Matter File"
              }
              searchPlaceholder="Filter attachments by filename…"
              emptyTitle="No attachments in this matter"
              emptyMessage="Upload documents in the Matter Files tab first."
              loadPage={async (q, _cursor, signal) => {
                if (!repository || !importMatter) {
                  return { items: [], nextCursor: null };
                }
                const ws = await repository.workspace(importMatter.id, signal);
                const needle = q.trim().toLowerCase();
                const filtered = needle
                  ? ws.attachments.filter((a) =>
                      (a.filename ?? "").toLowerCase().includes(needle),
                    )
                  : ws.attachments;
                return {
                  items: filtered.map((att) => ({
                    id: att.id,
                    title: att.filename || "Attachment",
                    subtitle: formatShortDate(att.created_at),
                    badgeStatus: att.processing_status ?? "indexed",
                    data: att,
                  })),
                  nextCursor: null,
                };
              }}
              onSelect={(opt) => {
                if (importMatter && opt.data) {
                  void handleImportMatterAttachment(importMatter.id, opt.data);
                }
              }}
              onBack={() => setImportStep("matter")}
              onClose={() => {
                setImportSheetOpen(false);
                setImportStep("matter");
              }}
            />
          )}
        </SheetModal>
      </View>
    );
  };

  const renderVaultListPane = () => {
    const readyVaults =
      vaultsRes.resource.state === "ready" ? filteredVaults : [];
    return (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <FlatList<VaultRecord>
          testID="vaults-list"
          data={readyVaults}
          keyExtractor={(v) => v.id}
          initialNumToRender={12}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              <RegisterHeader
                testID="screen-vaults"
                eyebrow="Document Repositories"
                title="Vaults & Review Tables"
                subtitle="Structured due diligence repositories, AI extraction matrices, and cross-document Q&A"
              />

              <View
                style={{ flexDirection: "row", gap: 8, alignItems: "center" }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <SearchBar
                    value={query}
                    onChangeText={setQuery}
                    onClear={() => setQuery("")}
                    placeholder="Filter vaults by name, code or matter..."
                    testID="vaults-search"
                  />
                </View>
                {canWrite ? (
                  <ActionChip
                    label={showCreate ? "Close" : "New"}
                    icon={showCreate ? "close-outline" : "add-outline"}
                    variant={showCreate ? "outline" : "primary"}
                    onPress={() => setShowCreate((v) => !v)}
                    testID="vaults-new-toggle"
                  />
                ) : null}
              </View>

              {showCreate ? (
                <SurfaceCard>
                  <SectionRule
                    title="Create New Vault"
                    icon="folder-open-outline"
                  />
                  <FocusedInput
                    label="Vault Name"
                    value={newName}
                    onChangeText={(next) => {
                      setNewName(next);
                      if (vaultFormError) setVaultFormError(null);
                    }}
                    placeholder="e.g. Acme Acquisition Data Room"
                    testID="vault-create-name"
                  />
                  <View style={{ gap: 6 }}>
                    <Text style={styles.fieldLabel}>Practice Area</Text>
                    <FilterChipRow
                      value={newPractice}
                      onChange={setNewPractice}
                      options={VAULT_PRACTICES}
                    />
                  </View>
                  <RecordPickerField
                    testID="vault-create-matter-trigger"
                    clearTestID="vault-create-matter-clear"
                    label="Linked Matter (optional)"
                    valueLabel={newLinkedMatter?.title ?? null}
                    valueSubtitle={newLinkedMatter?.subtitle ?? null}
                    placeholder="Link vault to a matter…"
                    onPress={() => setCreateMatterPickerOpen(true)}
                    onClear={() => setNewLinkedMatter(null)}
                  />
                  <FocusedInput
                    label="Description (optional)"
                    value={newDesc}
                    onChangeText={(next) => {
                      setNewDesc(next);
                      if (vaultFormError) setVaultFormError(null);
                    }}
                    placeholder="Scope of diligence or review objectives"
                    multiline
                    numberOfLines={2}
                    testID="vault-create-description"
                  />
                  {vaultFormError ? (
                    <InlineBanner tone="danger" message={vaultFormError} />
                  ) : null}
                  <ActionChip
                    label={creating ? "Creating..." : "Create Vault"}
                    icon="checkmark-outline"
                    variant="primary"
                    fullWidth
                    disabled={creating}
                    onPress={handleCreateVault}
                    testID="vault-create-submit"
                  />
                </SurfaceCard>
              ) : null}
            </View>
          }
          renderItem={({ item: v }) => (
            <SurfaceCard
              accentColor={
                splitMode && selectedVaultId === v.id ? colors.brand : undefined
              }
              onPress={() => {
                setSelectedVaultId(v.id);
                setSelectedDocId(null);
                setSelectedTableId(null);
                setDetailTab("documents");
                setAskAnswer(null);
                setAskError(null);
                setAskQuestion("");
                setShowCreateTable(false);
              }}
              testID={`vault-card-${v.id}`}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontFamily: fonts.sansMedium,
                    fontVariant: ["tabular-nums"],
                    fontSize: 12,
                    color: colors.brand,
                  }}
                >
                  {v.vault_code}
                </Text>
                <StatusMarker status={v.status} />
              </View>
              <Text
                style={{
                  color: colors.ink,
                  fontFamily: fonts.sansSemiBold,
                  fontSize: 16,
                }}
              >
                {v.name}
              </Text>
              {v.description ? (
                <Text numberOfLines={2} style={styles.muted}>
                  {v.description}
                </Text>
              ) : null}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <Text style={styles.label}>
                  {formatEnumLabel(v.practice_type)} · {v.document_count} doc
                  {v.document_count === 1 ? "" : "s"}
                </Text>
                {v.linked_matter_code ? (
                  <Text
                    style={[
                      styles.mono,
                      { fontSize: 12, color: colors.brand },
                    ]}
                  >
                    Matter {v.linked_matter_code}
                  </Text>
                ) : null}
              </View>
            </SurfaceCard>
          )}
          ListEmptyComponent={
            vaultsRes.resource.state !== "ready" ? (
              <ResourceView
                resource={vaultsRes.resource}
                reload={vaultsRes.reload}
              >
                {() => null}
              </ResourceView>
            ) : (
              <Empty
                title="No vaults found"
                message={
                  debouncedQuery.trim()
                    ? "Try a different filter term."
                    : "Create a vault to organize diligence sets and run AI review tables."
                }
              />
            )
          }
        />

        <RecordPickerSheet<Matter>
          testID="vault-create-matter-picker"
          visible={createMatterPickerOpen}
          title="Select Linked Matter"
          searchPlaceholder="Search matters by title, code, or CNR…"
          selectedId={newLinkedMatter?.id ?? null}
          selectedLabel={newLinkedMatter?.title ?? null}
          allowClear
          loadPage={(q, cursor, signal) =>
            loadMatterPickerOptions(repository, q, cursor, signal)
          }
          onSelect={(opt) =>
            setNewLinkedMatter({
              id: opt.id,
              title: opt.title,
              subtitle: opt.subtitle ?? undefined,
            })
          }
          onClear={() => setNewLinkedMatter(null)}
          onClose={() => setCreateMatterPickerOpen(false)}
        />
      </KeyboardAvoidingView>
    );
  };

  if (splitMode) {
    return (
      <View testID="vaults-split-view" style={{ flex: 1, flexDirection: "row" }}>
        <View
          style={{
            width: 340,
            borderRightWidth: 1,
            borderRightColor: colors.line,
          }}
        >
          {renderVaultListPane()}
        </View>
        <View style={{ flex: 1 }}>
          {selectedVaultId && selectedDocId ? (
            renderDocReader()
          ) : selectedVaultId && selectedTableId ? (
            renderMatrixView()
          ) : selectedVaultId ? (
            renderVaultDetailPane()
          ) : (
            <View
              style={[styles.content, { flex: 1, justifyContent: "center" }]}
            >
              <Empty
                icon="folder-open-outline"
                title="Select a vault"
                message="Choose a diligence vault on the left to inspect documents, review tables, and citations."
              />
            </View>
          )}
        </View>
      </View>
    );
  }

  // Document text reader drill-in
  if (selectedVaultId && selectedDocId) return renderDocReader();

  // Review Table Matrix drill-in
  if (selectedVaultId && selectedTableId) return renderMatrixView();

  // Vault Detail view
  if (selectedVaultId) return renderVaultDetailPane();

  // Vault List view
  return renderVaultListPane();
}

// ---------------------------------------------------------------------------
// 2. Firm Knowledge, Clause Bank, Precedents & Market Standards Screen
// ---------------------------------------------------------------------------

const CLAUSE_TIERS = [
  { value: "all", label: "All Tiers" },
  { value: "preferred", label: "Preferred" },
  { value: "fallback_1", label: "Fallback 1" },
  { value: "fallback_2", label: "Fallback 2" },
  { value: "walk_away", label: "Walk-away" },
];

const MARKET_CONTRACT_TYPES = [
  { value: "msa", label: "MSA" },
  { value: "sha", label: "SHA" },
  { value: "nda", label: "NDA" },
  { value: "spa", label: "SPA" },
  { value: "saas", label: "SaaS" },
  { value: "employment", label: "Employment" },
];

const REDLINE_STANCES: { value: PlaybookPartyStance; label: string }[] = [
  { value: "buyer", label: "Buyer" },
  { value: "seller", label: "Seller" },
  { value: "customer", label: "Customer" },
  { value: "vendor", label: "Vendor" },
  { value: "licensor", label: "Licensor" },
  { value: "licensee", label: "Licensee" },
  { value: "neutral", label: "Neutral" },
];

export function KnowledgeScreen({
  repo,
  repository,
  capabilities,
  onOpenDraft,
  onOpenMatter,
  backHandler,
}: {
  repo: LegalIntelVaultsRepository;
  repository?: Repository;
  parity?: WorkspaceParityRepository;
  legalIntel?: LegalIntelVaultsRepository;
  requestBytes?: RequestBytes;
  capabilities?: string[];
  onOpenDraft?: (matterId: string, draftId: string) => void;
  onOpenMatter?: (matterId: string) => void;
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canWrite = Boolean(
    capabilities?.some(
      (cap) =>
        cap === "knowledge:write" ||
        cap === "drafts:write" ||
        cap === "contracts:write" ||
        cap === "contracts:edit" ||
        cap === "drafts:create" ||
        cap === "drafts:edit" ||
        cap === "matters:write",
    ),
  );

  const [tab, setTab] = useState<
    "clauses" | "precedents" | "benchmarks" | "redline"
  >("clauses");
  const [clauseQuery, setClauseQuery] = useState("");
  const debouncedClauseQuery = useDebouncedValue(clauseQuery, 250);
  const [clauseTier, setClauseTier] = useState("all");
  const [expandedClauseId, setExpandedClauseId] = useState<string | null>(null);

  // Add Clause form
  const [showAddClause, setShowAddClause] = useState(false);
  const [clauseTitle, setClauseTitle] = useState("");
  const [clauseCategory, setClauseCategory] = useState("indemnification");
  const [clauseText, setClauseText] = useState("");
  const [clauseNote, setClauseNote] = useState("");
  const [savingClause, setSavingClause] = useState(false);
  const [clauseFormError, setClauseFormError] = useState<string | null>(null);

  // Precedents
  const [precQuery, setPrecQuery] = useState("");
  const debouncedPrecQuery = useDebouncedValue(precQuery, 250);
  const [selectedPrecKey, setSelectedPrecKey] = useState<string | null>(null);
  const [precTargetMatter, setPrecTargetMatter] =
    useState<MatterPickerRef | null>(null);
  const [precMatterPickerOpen, setPrecMatterPickerOpen] = useState(false);
  const [partyA, setPartyA] = useState("");
  const [partyB, setPartyB] = useState("");
  const [city, setCity] = useState("Mumbai");
  const [instantiating, setInstantiating] = useState(false);

  // Market standards
  const [contractTypeKey, setContractTypeKey] = useState("msa");

  // Word Redline & OOXML Import
  const [redlineStance, setRedlineStance] =
    useState<PlaybookPartyStance>("buyer");
  const [redlineContractType, setRedlineContractType] = useState("spa");
  const [redlineDocxBase64, setRedlineDocxBase64] = useState<string | null>(
    null,
  );
  const [redlineDocxFilename, setRedlineDocxFilename] = useState<string | null>(
    null,
  );
  const [redlineDocxSize, setRedlineDocxSize] = useState<number>(0);
  const [redlinePickingDocx, setRedlinePickingDocx] = useState(false);
  const [redlineContractText, setRedlineContractText] = useState("");
  const [redlineRunning, setRedlineRunning] = useState(false);
  const [redlineError, setRedlineError] = useState<string | null>(null);
  const [redlineResult, setRedlineResult] =
    useState<PlaybookRedlineResult | null>(null);

  const [importTargetMatter, setImportTargetMatter] =
    useState<MatterPickerRef | null>(null);
  const [importMatterPickerOpen, setImportMatterPickerOpen] = useState(false);
  const [importDraftTitle, setImportDraftTitle] = useState("");
  const [importingDocx, setImportingDocx] = useState(false);

  const clausesRes = useResource(
    `knowledge-clauses-${clauseTier}-${debouncedClauseQuery}`,
    (signal) =>
      repo.listClauses(
        { tier: clauseTier, q: debouncedClauseQuery || undefined },
        signal,
      ),
    tab === "clauses",
  );
  const precedentsRes = useResource(
    `knowledge-precedents-${debouncedPrecQuery}`,
    (signal) =>
      repo.listPrecedents({ q: debouncedPrecQuery || undefined }, signal),
    tab === "precedents" && !selectedPrecKey,
  );
  const precDetailRes = useResource(
    `knowledge-prec-detail-${selectedPrecKey ?? "none"}`,
    (signal) => repo.precedentDetail(selectedPrecKey!, signal),
    Boolean(selectedPrecKey),
  );
  const benchmarksRes = useResource(
    `knowledge-market-${contractTypeKey}`,
    (signal) => repo.marketStandards(contractTypeKey, signal),
    tab === "benchmarks",
  );

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (selectedPrecKey) {
        setSelectedPrecKey(null);
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, selectedPrecKey]);

  async function handleSaveClause() {
    if (savingClause) return;
    const titleErr = meaningfulTextError(clauseTitle, "Clause title", 3);
    if (titleErr) {
      setClauseFormError(titleErr);
      return;
    }
    if (clauseCategory.trim()) {
      const catErr = meaningfulTextError(clauseCategory, "Clause category", 2);
      if (catErr) {
        setClauseFormError(catErr);
        return;
      }
    }
    const textErr = meaningfulTextError(clauseText, "Clause text", 10, true);
    if (textErr) {
      setClauseFormError(textErr);
      return;
    }
    if (clauseNote.trim()) {
      const noteErr = meaningfulTextError(clauseNote, "Practice note", 3, true);
      if (noteErr) {
        setClauseFormError(noteErr);
        return;
      }
    }
    setClauseFormError(null);
    setSavingClause(true);
    try {
      await repo.createClause({
        title: clauseTitle.trim(),
        clause_category: clauseCategory.trim() || "general",
        tier: clauseTier === "all" ? "preferred" : clauseTier,
        clause_text: clauseText.trim(),
        practice_note: clauseNote.trim() || null,
      });
      setClauseTitle("");
      setClauseText("");
      setClauseNote("");
      setClauseFormError(null);
      setShowAddClause(false);
      clausesRes.reload();
      toast.show("Clause saved to firm bank", "success");
    } catch (error) {
      const msg = mutationFailureMessage(error, "Could not save firm clause.");
      setClauseFormError(msg);
      toast.show(msg, "danger");
    } finally {
      setSavingClause(false);
    }
  }

  async function handleInstantiate(prec: CorporatePrecedentDetail) {
    if (instantiating) return;
    setInstantiating(true);
    try {
      const res = await repo.instantiatePrecedent(prec.precedent_key, {
        matter_id: precTargetMatter?.id ?? null,
        title: `${prec.title}${partyA.trim() ? ` — ${partyA.trim()}` : ""}`,
        party_a_name: partyA.trim() || null,
        party_b_name: partyB.trim() || null,
        governing_city: city.trim() || "Mumbai",
      });
      toast.show(`Created draft (${res.section_count} sections)`, "success");
      if (onOpenDraft) {
        onOpenDraft(res.matter_id, res.draft_id);
      } else if (onOpenMatter) {
        onOpenMatter(res.matter_id);
      }
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not instantiate precedent draft."),
        "danger",
      );
    } finally {
      setInstantiating(false);
    }
  }

  async function handlePickRedlineDocx() {
    if (redlinePickingDocx || redlineRunning || importingDocx) return;
    setRedlinePickingDocx(true);
    setRedlineError(null);
    let pickedBytes: Uint8Array | null = null;
    try {
      const picked = await pickBoundedDocumentBytes({
        types: [
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ],
        maxBytes: MAX_DOCX_REDLINE_BYTES,
      });
      if (!picked) return;
      pickedBytes = picked.bytes;
      const b64 = encodeBytesBase64(picked.bytes);
      setRedlineDocxBase64(b64);
      setRedlineDocxFilename(picked.name);
      setRedlineDocxSize(picked.size);
      setRedlineResult(null);
      const stem = picked.name.replace(/\.[^.]+$/, "").trim();
      setImportDraftTitle(stem);
      toast.show(`Staged ${picked.name}`, "success");
    } catch (error) {
      setRedlineError(
        mutationFailureMessage(error, "Could not stage .docx agreement."),
      );
    } finally {
      pickedBytes?.fill(0);
      setRedlinePickingDocx(false);
    }
  }

  async function handleRunPlaybookRedline() {
    if (redlineRunning) return;
    if (!redlineDocxBase64 && redlineContractText.trim().length < 20) {
      setRedlineError(
        "Pick a .docx agreement or paste at least 20 characters of contract text.",
      );
      return;
    }
    setRedlineRunning(true);
    setRedlineError(null);
    try {
      const res = await repo.playbookRedline({
        contract_text: redlineContractText.trim() || null,
        docx_base64: redlineDocxBase64,
        filename: redlineDocxFilename || "contract.docx",
        party_stance: redlineStance,
        contract_type_key: redlineContractType,
      });
      setRedlineResult(res);
      toast.show(
        `Playbook audit complete (${res.deviation_count} deviation${res.deviation_count === 1 ? "" : "s"})`,
        "success",
      );
    } catch (error) {
      setRedlineError(
        mutationFailureMessage(error, "Could not run playbook redline."),
      );
    } finally {
      setRedlineRunning(false);
    }
  }

  async function handleImportDocxToDraft() {
    if (importingDocx) return;
    const activeBase64 =
      redlineResult?.redlined_docx_base64 || redlineDocxBase64;
    if (!activeBase64) {
      setRedlineError(
        "Pick a .docx file (or run a Playbook Redline first) to import into a Matter draft.",
      );
      return;
    }
    setImportingDocx(true);
    setRedlineError(null);
    try {
      const res = await repo.importDocxToDraft({
        docx_base64: activeBase64,
        filename:
          redlineResult?.filename ||
          redlineDocxFilename ||
          "imported-agreement.docx",
        title: importDraftTitle.trim() || null,
        matter_id: importTargetMatter?.id ?? null,
      });
      toast.show(
        `Imported "${res.title}" (${res.paragraph_count} paragraphs)`,
        "success",
      );
      if (onOpenDraft) {
        onOpenDraft(res.matter_id, res.draft_id);
      } else if (onOpenMatter) {
        onOpenMatter(res.matter_id);
      }
    } catch (error) {
      setRedlineError(
        mutationFailureMessage(error, "Could not import .docx into Matter draft."),
      );
    } finally {
      setImportingDocx(false);
    }
  }

  // Precedent detail drill-in
  if (selectedPrecKey) {
    return (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <ActionChip
            label="All Precedents"
            icon="arrow-back-outline"
            variant="outline"
            onPress={() => setSelectedPrecKey(null)}
          />
          <ResourceView
            resource={precDetailRes.resource}
            reload={precDetailRes.reload}
          >
            {(prec: CorporatePrecedentDetail) => (
              <View style={{ gap: 14 }}>
                <RegisterHeader
                  testID="screen-precedent-detail"
                  eyebrow={`${prec.short_code} · ${formatEnumLabel(prec.practice_group)}`}
                  title={prec.title}
                  subtitle={prec.summary}
                />
                <SurfaceCard>
                  <Fact
                    label="Default Stance"
                    value={formatEnumLabel(prec.default_party_stance)}
                  />
                  <Fact
                    label="Stamp Duty Guidance"
                    value={prec.stamp_duty_summary || "State-specific"}
                  />
                  <Fact
                    label="Governing Statutes"
                    value={prec.governing_statutes.join(", ") || "Indian law"}
                  />
                </SurfaceCard>

                {canWrite ? (
                  <SurfaceCard accentColor={colors.brand}>
                    <SectionRule
                      title="Instantiate Into Draft"
                      icon="document-text-outline"
                    />
                    <RecordPickerField
                      testID="precedent-matter-trigger"
                      clearTestID="precedent-matter-clear"
                      label="Target Matter (optional)"
                      valueLabel={precTargetMatter?.title ?? null}
                      valueSubtitle={precTargetMatter?.subtitle ?? null}
                      placeholder="Select target matter (or auto-create workspace)…"
                      onPress={() => setPrecMatterPickerOpen(true)}
                      onClear={() => setPrecTargetMatter(null)}
                    />
                    <FocusedInput
                      label="Party A (optional)"
                      value={partyA}
                      onChangeText={setPartyA}
                      placeholder="e.g. Acme Technologies Pvt. Ltd."
                    />
                    <FocusedInput
                      label="Party B (optional)"
                      value={partyB}
                      onChangeText={setPartyB}
                      placeholder="e.g. Horizon Ventures LLP"
                    />
                    <FocusedInput
                      label="Governing City / Seat"
                      value={city}
                      onChangeText={setCity}
                      placeholder="Mumbai"
                    />
                    <ActionChip
                      label={
                        instantiating
                          ? "Creating Draft..."
                          : "Create Draft from Precedent"
                      }
                      icon="sparkles-outline"
                      variant="primary"
                      fullWidth
                      disabled={instantiating}
                      onPress={() => handleInstantiate(prec)}
                      testID="precedent-instantiate-submit"
                    />
                  </SurfaceCard>
                ) : null}

                {prec.statutory_checklist.length > 0 ? (
                  <View style={{ gap: 8 }}>
                    <SectionRule
                      title="Statutory Compliance Checklist"
                      icon="shield-checkmark-outline"
                    />
                    {prec.statutory_checklist.map((item, idx) => (
                      <SurfaceCard
                        key={idx}
                        accentColor={item.mandatory ? colors.warning : undefined}
                      >
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              color: colors.ink,
                              fontFamily: fonts.sansSemiBold,
                              fontSize: 14,
                            }}
                          >
                            {item.statute_or_regulator}
                          </Text>
                          <Text
                            style={{
                              fontFamily: fonts.sansMedium,
                              fontVariant: ["tabular-nums"],
                              fontSize: 12,
                              color: item.mandatory
                                ? colors.warning
                                : colors.muted,
                              flexShrink: 0,
                            }}
                          >
                            {item.mandatory ? "MANDATORY" : "ADVISORY"}
                          </Text>
                        </View>
                        <Text style={styles.body}>{item.requirement}</Text>
                      </SurfaceCard>
                    ))}
                  </View>
                ) : null}

                {prec.sections.length > 0 ? (
                  <View style={{ gap: 8 }}>
                    <SectionRule
                      title={`Template Outline (${prec.sections.length} Sections)`}
                      icon="list-outline"
                    />
                    {prec.sections.map((sec, idx) => (
                      <SurfaceCard key={idx}>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 14.5,
                          }}
                        >
                          {sec.section_number ? `${sec.section_number}. ` : ""}
                          {sec.heading}
                        </Text>
                        <Text style={styles.body}>{sec.body}</Text>
                        {sec.practice_note ? (
                          <Text
                            style={styles.muted}
                          >
                            Note: {sec.practice_note}
                          </Text>
                        ) : null}
                      </SurfaceCard>
                    ))}
                  </View>
                ) : null}
              </View>
            )}
          </ResourceView>

          <RecordPickerSheet<Matter>
            testID="precedent-matter-picker"
            visible={precMatterPickerOpen}
            title="Select Target Matter"
            searchPlaceholder="Search matters by title, code, or CNR…"
            selectedId={precTargetMatter?.id ?? null}
            selectedLabel={precTargetMatter?.title ?? null}
            allowClear
            loadPage={(q, cursor, signal) =>
              loadMatterPickerOptions(repository, q, cursor, signal)
            }
            onSelect={(opt) =>
              setPrecTargetMatter({
                id: opt.id,
                title: opt.title,
                subtitle: opt.subtitle ?? undefined,
              })
            }
            onClear={() => setPrecTargetMatter(null)}
            onClose={() => setPrecMatterPickerOpen(false)}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RegisterHeader
          testID="screen-knowledge"
          eyebrow="Firm Knowledge Base"
          title="Clauses and precedents"
          subtitle="Approved clauses, Indian corporate precedents, live market benchmarks & Word playbook redlines"
        />

        <HorizontalTabStrip
          value={tab}
          onChange={setTab}
          tabs={[
            {
              value: "clauses",
              label: "Clause Bank",
              testID: "knowledge-tab-clauses",
            },
            {
              value: "precedents",
              label: "Precedents",
              testID: "knowledge-tab-precedents",
            },
            {
              value: "benchmarks",
              label: "Market Standards",
              testID: "knowledge-tab-benchmarks",
            },
            {
              value: "redline",
              label: "Word Redline",
              testID: "knowledge-tab-redline",
            },
          ]}
        />

        {tab === "clauses" ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <SearchBar
                  value={clauseQuery}
                  onChangeText={setClauseQuery}
                  onClear={() => setClauseQuery("")}
                  placeholder="Search clauses by title or text..."
                  testID="knowledge-clause-search"
                />
              </View>
              {canWrite ? (
                <ActionChip
                  testID="knowledge-add-clause-toggle"
                  label={showAddClause ? "Close" : "Add"}
                  icon={showAddClause ? "close-outline" : "add-outline"}
                  variant={showAddClause ? "outline" : "primary"}
                  onPress={() => setShowAddClause((v) => !v)}
                />
              ) : null}
            </View>
            <FilterChipRow
              value={clauseTier}
              onChange={setClauseTier}
              options={CLAUSE_TIERS}
            />

            {showAddClause ? (
              <SurfaceCard>
                <SectionRule title="Add Approved Clause" icon="bookmark-outline" />
                <FocusedInput
                  testID="clause-create-title"
                  label="Clause Title"
                  value={clauseTitle}
                  onChangeText={(next) => {
                    setClauseTitle(next);
                    if (clauseFormError) setClauseFormError(null);
                  }}
                  placeholder="e.g. Capped Indemnity (100% Contract Value)"
                />
                <FocusedInput
                  testID="clause-create-category"
                  label="Category"
                  value={clauseCategory}
                  onChangeText={(next) => {
                    setClauseCategory(next);
                    if (clauseFormError) setClauseFormError(null);
                  }}
                  placeholder="indemnification, limitation_of_liability, arbitration..."
                />
                <FocusedInput
                  testID="clause-create-text"
                  label="Clause Text"
                  value={clauseText}
                  onChangeText={(next) => {
                    setClauseText(next);
                    if (clauseFormError) setClauseFormError(null);
                  }}
                  placeholder="Full legal drafting text..."
                  multiline
                  numberOfLines={4}
                />
                <FocusedInput
                  testID="clause-create-note"
                  label="Practice Note (optional)"
                  value={clauseNote}
                  onChangeText={(next) => {
                    setClauseNote(next);
                    if (clauseFormError) setClauseFormError(null);
                  }}
                  placeholder="Negotiation fallback guidance"
                  multiline
                  numberOfLines={2}
                />
                {clauseFormError ? (
                  <InlineBanner tone="danger" message={clauseFormError} />
                ) : null}
                <ActionChip
                  testID="clause-create-submit"
                  label={savingClause ? "Saving..." : "Save to Clause Bank"}
                  icon="checkmark-outline"
                  variant="primary"
                  fullWidth
                  disabled={savingClause}
                  onPress={handleSaveClause}
                />
              </SurfaceCard>
            ) : null}

            <ResourceView
              resource={clausesRes.resource}
              reload={clausesRes.reload}
            >
              {(data) =>
                data.clauses.length === 0 ? (
                  <Empty
                    title="No matching clauses"
                    message="Broaden your search or add a new approved clause to the firm bank."
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    {data.clauses.map((c: FirmClause) => {
                      const open = expandedClauseId === c.id;
                      return (
                        <SurfaceCard
                          key={c.id}
                          onPress={() =>
                            setExpandedClauseId(open ? null : c.id)
                          }
                        >
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: 8,
                            }}
                          >
                            <Text
                              style={{
                                flex: 1,
                                minWidth: 0,
                                color: colors.ink,
                                fontFamily: fonts.sansSemiBold,
                                fontSize: 15,
                              }}
                            >
                              {c.title}
                            </Text>
                            <StatusMarker status={c.tier} />
                          </View>
                          <Text style={styles.label}>
                            {formatEnumLabel(c.clause_category)} ·{" "}
                            {formatEnumLabel(c.party_stance)} · {c.jurisdiction}
                            {c.usage_count > 0
                              ? ` · Used ${c.usage_count}x`
                              : ""}
                          </Text>
                          <Text
                            numberOfLines={open ? undefined : 3}
                            style={styles.body}
                          >
                            {c.clause_text}
                          </Text>
                          {open && c.practice_note ? (
                            <InlineBanner
                              tone="info"
                              title="Practice Note"
                              message={c.practice_note}
                            />
                          ) : null}
                          {open && c.negotiation_rationale ? (
                            <InlineBanner
                              tone="accent"
                              title="Negotiation Rationale"
                              message={c.negotiation_rationale}
                            />
                          ) : null}
                        </SurfaceCard>
                      );
                    })}
                  </View>
                )
              }
            </ResourceView>
          </View>
        ) : null}

        {tab === "precedents" ? (
          <View style={{ gap: 12 }}>
            <SearchBar
              value={precQuery}
              onChangeText={setPrecQuery}
              onClear={() => setPrecQuery("")}
              placeholder="Search Indian corporate & litigation precedents..."
              testID="knowledge-precedents-search"
            />
            <ResourceView
              resource={precedentsRes.resource}
              reload={precedentsRes.reload}
            >
              {(data) =>
                data.precedents.length === 0 ? (
                  <Empty
                    title="No precedents match"
                    message="Try clearing the search query to browse the full precedent catalog."
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    {data.precedents.map((p) => (
                      <SurfaceCard
                        key={p.precedent_key}
                        onPress={() => setSelectedPrecKey(p.precedent_key)}
                        testID={`precedent-card-${p.precedent_key}`}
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
                              flex: 1,
                              minWidth: 0,
                              fontFamily: fonts.sansMedium,
                              fontVariant: ["tabular-nums"],
                              fontSize: 12,
                              color: colors.brand,
                            }}
                          >
                            {p.short_code} · {p.section_count} sections
                          </Text>
                          <ChamberIcon
                            name="chevron-forward"
                            size={16}
                            color={colors.muted}
                          />
                        </View>
                        <Text
                          style={{
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15.5,
                          }}
                        >
                          {p.title}
                        </Text>
                        <Text numberOfLines={2} style={styles.muted}>
                          {p.summary}
                        </Text>
                        <Text style={styles.label}>
                          {formatEnumLabel(p.practice_group)} ·{" "}
                          {p.governing_statutes.slice(0, 2).join(", ")}
                        </Text>
                      </SurfaceCard>
                    ))}
                  </View>
                )
              }
            </ResourceView>
          </View>
        ) : null}

        {tab === "benchmarks" ? (
          <View style={{ gap: 12 }}>
            <FilterChipRow
              value={contractTypeKey}
              onChange={setContractTypeKey}
              options={MARKET_CONTRACT_TYPES}
            />
            <ResourceView
              resource={benchmarksRes.resource}
              reload={benchmarksRes.reload}
            >
              {(bm) => (
                <View style={{ gap: 12 }}>
                  <CounterStrip
                    items={[
                      {
                        key: "contract-type",
                        label: "Contract Type",
                        value: bm.contract_type_key.toUpperCase(),
                      },
                      {
                        key: "firm-clauses",
                        label: "Firm Clauses",
                        value: bm.firm_clause_sample_count,
                      },
                      {
                        key: "vault-cells",
                        label: "Vault Cells",
                        value: bm.vault_cell_sample_count,
                      },
                    ]}
                  />
                  {bm.numeric_benchmarks.map((m) => (
                    <SurfaceCard key={m.metric_key}>
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15,
                          }}
                        >
                          {m.metric_label}
                        </Text>
                        <Text
                          style={{
                            fontFamily: fonts.sansMedium,
                            fontVariant: ["tabular-nums"],
                            fontSize: 12,
                            color: colors.brand,
                            flexShrink: 0,
                          }}
                        >
                          Median {m.p50_median}
                          {m.unit ? ` ${m.unit}` : ""}
                        </Text>
                      </View>
                      <Text style={[styles.mono, { fontSize: 12 }]}>
                        P25: {m.p25} · P50: {m.p50_median} · P75: {m.p75} ·
                        P90: {m.p90}
                        {m.firm_average !== null
                          ? ` · Firm Avg: ${m.firm_average}`
                          : ""}
                      </Text>
                      {m.market_standard_band ? (
                        <Text style={styles.label}>
                          Market band: {m.market_standard_band} · Off-market:{" "}
                          {m.off_market_threshold}
                        </Text>
                      ) : null}
                      {m.rating_guidance ? (
                        <Text style={styles.muted}>{m.rating_guidance}</Text>
                      ) : null}
                    </SurfaceCard>
                  ))}

                  {bm.categorical_benchmarks.map((cb) => (
                    <SurfaceCard key={cb.metric_key}>
                      <Text
                        style={{
                          color: colors.ink,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 15,
                        }}
                      >
                        {cb.metric_label}
                      </Text>
                      {cb.distribution.map((d, i) => (
                        <View key={i} style={{ gap: 4 }}>
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: 8,
                            }}
                          >
                            <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                              {d.label}
                              {d.is_market_standard ? " (Market Standard)" : ""}
                            </Text>
                            <Text style={[styles.mono, { flexShrink: 0 }]}>{d.percentage}%</Text>
                          </View>
                          <View
                            style={{
                              height: 6,
                              borderRadius: radii.pill,
                              backgroundColor: colors.surfaceMuted,
                              overflow: "hidden",
                            }}
                          >
                            <View
                              style={{
                                height: "100%",
                                width: `${Math.min(100, Math.max(0, d.percentage))}%`,
                                backgroundColor: d.is_market_standard
                                  ? colors.brand
                                  : colors.muted,
                              }}
                            />
                          </View>
                        </View>
                      ))}
                    </SurfaceCard>
                  ))}
                </View>
              )}
            </ResourceView>
          </View>
        ) : null}

        {tab === "redline" ? (
          <View style={{ gap: 12 }}>
            {redlineError ? (
              <InlineBanner tone="danger" message={redlineError} />
            ) : null}

            <SurfaceCard>
              <SectionRule
                title="OOXML Playbook Redline"
                icon="git-compare-outline"
              />
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Contract Type</Text>
                <FilterChipRow
                  value={redlineContractType}
                  onChange={setRedlineContractType}
                  options={MARKET_CONTRACT_TYPES}
                />
              </View>
              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Client Party Stance</Text>
                <FilterChipRow
                  value={redlineStance}
                  onChange={setRedlineStance}
                  options={REDLINE_STANCES}
                />
              </View>

              <View style={styles.row}>
                <ActionChip
                  testID="redline-pick-docx"
                  label={
                    redlinePickingDocx
                      ? "Reading .docx…"
                      : "Pick .docx agreement"
                  }
                  icon="cloud-upload-outline"
                  variant="secondary"
                  disabled={redlinePickingDocx || redlineRunning || importingDocx}
                  onPress={() => void handlePickRedlineDocx()}
                />
                {redlineDocxFilename ? (
                  <>
                    <StatusMarker
                      status="verified"
                      label={`${redlineDocxFilename} (${formatBytes(redlineDocxSize)})`}
                    />
                    <ActionChip
                      testID="redline-clear-docx"
                      label="Clear"
                      icon="close-outline"
                      variant="outline"
                      onPress={() => {
                        setRedlineDocxBase64(null);
                        setRedlineDocxFilename(null);
                        setRedlineDocxSize(0);
                        setRedlineResult(null);
                        setImportDraftTitle("");
                        setRedlineError(null);
                      }}
                    />
                  </>
                ) : null}
              </View>

              <FocusedInput
                testID="redline-contract-text"
                label="Or Paste Contract Text (fallback when no .docx is picked)"
                value={redlineContractText}
                onChangeText={setRedlineContractText}
                placeholder="Paste counterparty agreement or indemnity/liability clauses to audit against firm playbook..."
                multiline
                minHeight={100}
              />

              <ActionChip
                testID="redline-run-submit"
                label={
                  redlineRunning
                    ? "Running Playbook Redline…"
                    : "Run Playbook Redline"
                }
                icon="sparkles-outline"
                variant="primary"
                fullWidth
                disabled={redlineRunning}
                onPress={() => void handleRunPlaybookRedline()}
              />
            </SurfaceCard>

            {redlineResult ? (
              <View style={{ gap: 10 }}>
                <CounterStrip
                  items={[
                    {
                      key: "risk",
                      label: "Risk Score",
                      value: `${Math.round(redlineResult.overall_risk_score)}`,
                      tone:
                        redlineResult.overall_risk_score >= 60
                          ? "danger"
                          : redlineResult.overall_risk_score >= 30
                            ? "warning"
                            : "success",
                    },
                    {
                      key: "deviations",
                      label: "Deviations",
                      value: redlineResult.deviation_count,
                      tone:
                        redlineResult.deviation_count > 0 ? "danger" : "success",
                    },
                    {
                      key: "missing",
                      label: "Missing Clauses",
                      value: redlineResult.missing_protection_count,
                      tone:
                        redlineResult.missing_protection_count > 0
                          ? "warning"
                          : "default",
                    },
                    {
                      key: "compliant",
                      label: "Compliant",
                      value: redlineResult.compliant_count,
                      tone: "success",
                    },
                  ]}
                />

                <SurfaceCard>
                  <Text style={styles.sectionLabel}>
                    Native Word Tracked Changes Generated
                  </Text>
                  <Text style={styles.body}>
                    {redlineResult.ooxml_inspection.insertion_count} insertion(s)
                    · {redlineResult.ooxml_inspection.deletion_count} deletion(s)
                    · {redlineResult.ooxml_inspection.comment_count} margin
                    comment(s)
                  </Text>
                </SurfaceCard>

                {redlineResult.findings.map((f) => (
                  <SurfaceCard
                    key={f.finding_id}
                    accentColor={
                      f.severity === "high" || f.severity === "critical"
                        ? colors.danger
                        : f.status === "compliant"
                          ? colors.success
                          : colors.warning
                    }
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          flex: 1,
                          minWidth: 0,
                          color: colors.ink,
                          fontFamily: fonts.sansSemiBold,
                          fontSize: 15,
                        }}
                      >
                        {f.rule_name}
                      </Text>
                      <StatusMarker status={f.status} />
                    </View>
                    <Text style={styles.label}>
                      {formatEnumLabel(f.clause_category)} ·{" "}
                      {formatEnumLabel(f.severity)} severity
                      {f.section_heading ? ` · ${f.section_heading}` : ""}
                    </Text>
                    {f.original_excerpt ? (
                      <Text style={styles.muted}>
                        Original: {f.original_excerpt}
                      </Text>
                    ) : null}
                    {f.proposed_rewrite ? (
                      <Text style={styles.body}>
                        Proposed: {f.proposed_rewrite}
                      </Text>
                    ) : null}
                    {f.negotiation_rationale ? (
                      <InlineBanner
                        tone="info"
                        title="Negotiation Rationale"
                        message={f.negotiation_rationale}
                      />
                    ) : null}
                  </SurfaceCard>
                ))}
              </View>
            ) : null}

            {canWrite ? (
              <SurfaceCard accentColor={colors.brand}>
                <SectionRule
                  title="Import .docx to Matter Draft"
                  icon="document-attach-outline"
                />
                <RecordPickerField
                  testID="redline-import-matter-trigger"
                  clearTestID="redline-import-matter-clear"
                  label="Target Matter (optional)"
                  valueLabel={importTargetMatter?.title ?? null}
                  valueSubtitle={importTargetMatter?.subtitle ?? null}
                  placeholder="Select matter to receive imported draft…"
                  onPress={() => setImportMatterPickerOpen(true)}
                  onClear={() => setImportTargetMatter(null)}
                />
                <FocusedInput
                  testID="redline-import-title"
                  label="Draft Title (optional)"
                  value={importDraftTitle}
                  onChangeText={setImportDraftTitle}
                  placeholder="e.g. Acme Series B SPA — Playbook Redline"
                />
                <ActionChip
                  testID="redline-import-to-draft"
                  label={
                    importingDocx
                      ? "Importing .docx…"
                      : "Import .docx to Matter draft"
                  }
                  icon="arrow-forward-circle-outline"
                  variant="primary"
                  fullWidth
                  disabled={
                    importingDocx ||
                    (!redlineDocxBase64 &&
                      !redlineResult?.redlined_docx_base64)
                  }
                  onPress={() => void handleImportDocxToDraft()}
                />
              </SurfaceCard>
            ) : null}

            <RecordPickerSheet<Matter>
              testID="redline-import-matter-picker"
              visible={importMatterPickerOpen}
              title="Select Target Matter for Draft Import"
              searchPlaceholder="Search matters by title, code, or CNR…"
              selectedId={importTargetMatter?.id ?? null}
              selectedLabel={importTargetMatter?.title ?? null}
              allowClear
              loadPage={(q, cursor, signal) =>
                loadMatterPickerOptions(repository, q, cursor, signal)
              }
              onSelect={(opt) =>
                setImportTargetMatter({
                  id: opt.id,
                  title: opt.title,
                  subtitle: opt.subtitle ?? undefined,
                })
              }
              onClear={() => setImportTargetMatter(null)}
              onClose={() => setImportMatterPickerOpen(false)}
            />
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
