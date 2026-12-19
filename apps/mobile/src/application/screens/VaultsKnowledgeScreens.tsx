import React, { useEffect, useMemo, useState } from "react";
import {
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
  CounterStrip,
  FilterChipRow,
  FocusedInput,
  HorizontalTabStrip,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
  useToast,
} from "../../components/BoundRegister";
import { colors, fonts, radii, styles } from "../../components/theme";
import { mutationFailureMessage } from "../../domain/repository";
import type {
  CellReviewStatus,
  CorporatePrecedentDetail,
  FirmClause,
  LegalIntelVaultsRepository,
  VaultAskAnswer,
  VaultDocumentDetail,
  VaultExtractionCell,
  VaultRecord,
  VaultReviewTableMatrix,
} from "../../domain/legal-intel-vaults";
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

export function VaultsScreen({
  repo,
  capabilities,
  backHandler,
}: {
  repo: LegalIntelVaultsRepository;
  capabilities?: string[];
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canWrite = Boolean(
    capabilities?.some(
      (cap) =>
        cap === "contracts:edit" ||
        cap === "contracts:create" ||
        cap === "documents:upload" ||
        cap === "matters:write",
    ),
  );

  const [query, setQuery] = useState("");
  const [selectedVaultId, setSelectedVaultId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"documents" | "tables" | "ask">(
    "documents",
  );
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  // Create vault form
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPractice, setNewPractice] = useState("corporate_ma");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);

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
    setMatrixOverride(null);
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
    const q = query.trim().toLowerCase();
    if (!q) return vaultsRes.resource.data;
    return vaultsRes.resource.data.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.vault_code.toLowerCase().includes(q) ||
        v.practice_type.toLowerCase().includes(q) ||
        (v.linked_matter_title ?? "").toLowerCase().includes(q),
    );
  }, [vaultsRes.resource, query]);

  const activeMatrix: VaultReviewTableMatrix | null =
    matrixOverride ??
    (matrixRes.resource.state === "ready" ? matrixRes.resource.data : null);

  async function handleCreateVault() {
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      const created = await repo.createVault({
        name: newName.trim(),
        practice_type: newPractice,
        description: newDesc.trim() || null,
      });
      setNewName("");
      setNewDesc("");
      setShowCreate(false);
      vaultsRes.reload();
      setSelectedVaultId(created.id);
      toast.show("Vault created", "success");
    } catch (error) {
      toast.show(mutationFailureMessage(error, "Could not create vault."), "danger");
    } finally {
      setCreating(false);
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
    setAsking(true);
    setAskError(null);
    try {
      const res = await repo.askVault(selectedVaultId, askQuestion.trim());
      setAskAnswer(res);
    } catch (error) {
      setAskError(
        mutationFailureMessage(error, "Could not query vault documents."),
      );
    } finally {
      setAsking(false);
    }
  }

  // Document text reader drill-in
  if (selectedVaultId && selectedDocId) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ActionChip
          label="Back to Vault"
          icon="arrow-back-outline"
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
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: fonts.monoMedium,
                          fontSize: 12,
                          color: colors.brand,
                        }}
                      >
                        Page {p.page_number}
                      </Text>
                      {p.headings.length > 0 ? (
                        <Text
                          numberOfLines={1}
                          style={[styles.label, { flex: 1, textAlign: "right" }]}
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
      </ScrollView>
    );
  }

  // Review Table Matrix drill-in
  if (selectedVaultId && selectedTableId) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <ActionChip
            label="Back to Vault"
            icon="arrow-back-outline"
            variant="outline"
            onPress={() => setSelectedTableId(null)}
          />
          {canWrite ? (
            <ActionChip
              label={busyTable ? "Running..." : "Run Extraction"}
              icon="play-outline"
              variant="primary"
              disabled={busyTable}
              onPress={handleRunTable}
            />
          ) : null}
        </View>
        <ResourceView resource={matrixRes.resource} reload={matrixRes.reload}>
          {() => {
            if (!activeMatrix) return null;
            const colMap = new Map(
              activeMatrix.table.columns.map((c) => [c.key, c.label]),
            );
            const docMap = new Map(
              activeMatrix.documents.map((d) => [d.id, d.filename]),
            );
            const s = activeMatrix.summary_stats;
            return (
              <View style={{ gap: 14 }}>
                <RegisterHeader
                  testID="screen-vault-matrix"
                  eyebrow="AI Review Table"
                  title={activeMatrix.table.name}
                  subtitle={`${activeMatrix.table.columns.length} columns · ${activeMatrix.documents.length} documents`}
                />
                <CounterStrip
                  items={[
                    { key: "populated", label: "Populated", value: s.populated_cells },
                    { key: "approved", label: "Approved", value: s.approved_cells, tone: "success" },
                    { key: "flagged", label: "Flagged", value: s.flagged_cells, tone: "warning" },
                    { key: "high-risk", label: "High Risk", value: s.high_risk_cells, tone: "danger" },
                  ]}
                />
                {activeMatrix.cells.length === 0 ? (
                  <Empty
                    title="No extracted cells yet"
                    message="Run extraction after uploading documents to populate this review matrix."
                  />
                ) : (
                  activeMatrix.cells.map((cell) => {
                    const isHighRisk =
                      (cell.risk_level ?? "").toLowerCase() === "high" ||
                      (cell.risk_level ?? "").toLowerCase() === "critical";
                    return (
                      <SurfaceCard
                        key={cell.id}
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
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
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
                          {cell.section_heading
                            ? ` · ${cell.section_heading}`
                            : ""}
                        </Text>
                        <Text style={styles.body}>
                          {cell.extracted_value ?? "Not detected in document"}
                        </Text>
                        {cell.verbatim_quote ? (
                          <View
                            style={{
                              borderLeftWidth: 2,
                              borderLeftColor: colors.accent,
                              paddingLeft: 10,
                              paddingVertical: 4,
                              backgroundColor: colors.surfaceMuted,
                              borderRadius: radii.sm,
                            }}
                          >
                            <Text
                              style={[
                                styles.muted,
                                { fontStyle: "italic", fontSize: 13 },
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
                          <Text style={[styles.mono, { fontSize: 11.5 }]}>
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
                                onPress={() =>
                                  handleCellStatus(cell, "approved")
                                }
                              />
                              <ActionChip
                                label="Flag"
                                icon="flag-outline"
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
                  })
                )}
              </View>
            );
          }}
        </ResourceView>
      </ScrollView>
    );
  }

  // Vault Detail view
  if (selectedVaultId) {
    return (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <ActionChip
            label="All Vaults"
            icon="arrow-back-outline"
            variant="outline"
            onPress={() => {
              setSelectedVaultId(null);
              setAskAnswer(null);
              setAskError(null);
            }}
          />
          <ResourceView resource={detailRes.resource} reload={detailRes.reload}>
            {(detail) => (
              <View style={{ gap: 14 }}>
                <RegisterHeader
                  testID="screen-vault-detail"
                  eyebrow={`${detail.vault.vault_code} · ${formatEnumLabel(detail.vault.practice_type)}`}
                  title={detail.vault.name}
                  subtitle={
                    detail.vault.description ??
                    `${detail.documents.length} document${detail.documents.length === 1 ? "" : "s"} · ${detail.review_tables.length} review table${detail.review_tables.length === 1 ? "" : "s"}`
                  }
                />
                <HorizontalTabStrip
                  value={detailTab}
                  onChange={setDetailTab}
                  tabs={[
                    {
                      value: "documents",
                      label: "Documents",
                      count: detail.documents.length,
                      testID: "vault-tab-documents",
                    },
                    {
                      value: "tables",
                      label: "Review Tables",
                      count: detail.review_tables.length,
                      testID: "vault-tab-tables",
                    },
                    {
                      value: "ask",
                      label: "Ask Vault",
                      testID: "vault-tab-ask",
                    },
                  ]}
                />

                {detailTab === "documents" ? (
                  detail.documents.length === 0 ? (
                    <Empty
                      title="No documents in this vault"
                      message="Upload files from CaseOps Web or linked matters to index and query them here."
                    />
                  ) : (
                    <View style={{ gap: 10 }}>
                      {detail.documents.map((doc) => (
                        <SurfaceCard
                          key={doc.id}
                          onPress={() => setSelectedDocId(doc.id)}
                          testID={`vault-doc-${doc.id}`}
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
                                color: colors.ink,
                                fontFamily: fonts.sansSemiBold,
                                fontSize: 15,
                              }}
                            >
                              {doc.filename}
                            </Text>
                            <StatusMarker status={doc.processing_status} />
                          </View>
                          <Text style={styles.label}>
                            {doc.folder_path} · {doc.page_count} pp ·{" "}
                            {formatBytes(doc.byte_size)}
                            {doc.doc_classification
                              ? ` · ${formatEnumLabel(doc.doc_classification)}`
                              : ""}
                          </Text>
                        </SurfaceCard>
                      ))}
                    </View>
                  )
                ) : null}

                {detailTab === "tables" ? (
                  <View style={{ gap: 12 }}>
                    {canWrite ? (
                      <ActionChip
                        label={
                          showCreateTable ? "Cancel" : "New Review Table"
                        }
                        icon={showCreateTable ? "close-outline" : "add-outline"}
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
                              gap: 8,
                            }}
                          >
                            <Text
                              style={{
                                flex: 1,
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
                      <SurfaceCard accentColor={colors.accent}>
                        <Text style={styles.label}>
                          Scanned {askAnswer.searched_document_count} doc
                          {askAnswer.searched_document_count === 1 ? "" : "s"} ·{" "}
                          {askAnswer.citations.length} citation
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
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // Vault List view
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RegisterHeader
          testID="screen-vaults"
          eyebrow="Document Repositories"
          title="Vaults & Review Tables"
          subtitle="Structured due diligence repositories, AI extraction matrices, and cross-document Q&A"
        />

        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <View style={{ flex: 1 }}>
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
            <SectionRule title="Create New Vault" icon="folder-open-outline" />
            <FocusedInput
              label="Vault Name"
              value={newName}
              onChangeText={setNewName}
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
            <FocusedInput
              label="Description (optional)"
              value={newDesc}
              onChangeText={setNewDesc}
              placeholder="Scope of diligence or review objectives"
              multiline
              numberOfLines={2}
            />
            <ActionChip
              label={creating ? "Creating..." : "Create Vault"}
              icon="checkmark-outline"
              variant="primary"
              fullWidth
              disabled={!newName.trim() || creating}
              onPress={handleCreateVault}
              testID="vault-create-submit"
            />
          </SurfaceCard>
        ) : null}

        <ResourceView resource={vaultsRes.resource} reload={vaultsRes.reload}>
          {() =>
            filteredVaults.length === 0 ? (
              <Empty
                title="No vaults found"
                message={
                  query.trim()
                    ? "Try a different filter term."
                    : "Create a vault to organize diligence sets and run AI review tables."
                }
              />
            ) : (
              <View style={{ gap: 10 }}>
                {filteredVaults.map((v: VaultRecord) => (
                  <SurfaceCard
                    key={v.id}
                    onPress={() => {
                      setSelectedVaultId(v.id);
                      setDetailTab("documents");
                    }}
                    testID={`vault-card-${v.id}`}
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
                          fontFamily: fonts.monoMedium,
                          fontSize: 11.5,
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
                        {formatEnumLabel(v.practice_type)} · {v.document_count}{" "}
                        doc{v.document_count === 1 ? "" : "s"}
                      </Text>
                      {v.linked_matter_code ? (
                        <Text
                          style={[
                            styles.mono,
                            { fontSize: 11.5, color: colors.accent },
                          ]}
                        >
                          Matter {v.linked_matter_code}
                        </Text>
                      ) : null}
                    </View>
                  </SurfaceCard>
                ))}
              </View>
            )
          }
        </ResourceView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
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

export function KnowledgeScreen({
  repo,
  capabilities,
  onOpenDraft,
  backHandler,
}: {
  repo: LegalIntelVaultsRepository;
  capabilities?: string[];
  onOpenDraft?: (matterId: string, draftId: string) => void;
  backHandler?: React.MutableRefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const canWrite = Boolean(
    capabilities?.some(
      (cap) =>
        cap === "contracts:edit" ||
        cap === "drafts:create" ||
        cap === "drafts:edit" ||
        cap === "matters:write",
    ),
  );

  const [tab, setTab] = useState<"clauses" | "precedents" | "benchmarks">(
    "clauses",
  );
  const [clauseQuery, setClauseQuery] = useState("");
  const [clauseTier, setClauseTier] = useState("all");
  const [expandedClauseId, setExpandedClauseId] = useState<string | null>(null);

  // Add Clause form
  const [showAddClause, setShowAddClause] = useState(false);
  const [clauseTitle, setClauseTitle] = useState("");
  const [clauseCategory, setClauseCategory] = useState("indemnification");
  const [clauseText, setClauseText] = useState("");
  const [clauseNote, setClauseNote] = useState("");
  const [savingClause, setSavingClause] = useState(false);

  // Precedents
  const [precQuery, setPrecQuery] = useState("");
  const [selectedPrecKey, setSelectedPrecKey] = useState<string | null>(null);
  const [partyA, setPartyA] = useState("");
  const [partyB, setPartyB] = useState("");
  const [city, setCity] = useState("Mumbai");
  const [instantiating, setInstantiating] = useState(false);

  // Market standards
  const [contractTypeKey, setContractTypeKey] = useState("msa");

  const clausesRes = useResource(
    `knowledge-clauses-${clauseTier}-${clauseQuery}`,
    (signal) =>
      repo.listClauses({ tier: clauseTier, q: clauseQuery || undefined }, signal),
    tab === "clauses",
  );
  const precedentsRes = useResource(
    `knowledge-precedents-${precQuery}`,
    (signal) =>
      repo.listPrecedents({ q: precQuery || undefined }, signal),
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
    if (!clauseTitle.trim() || !clauseText.trim() || savingClause) return;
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
      setShowAddClause(false);
      clausesRes.reload();
      toast.show("Clause saved to firm bank", "success");
    } catch (error) {
      toast.show(
        mutationFailureMessage(error, "Could not save firm clause."),
        "danger",
      );
    } finally {
      setSavingClause(false);
    }
  }

  async function handleInstantiate(prec: CorporatePrecedentDetail) {
    if (instantiating) return;
    setInstantiating(true);
    try {
      const res = await repo.instantiatePrecedent(prec.precedent_key, {
        title: `${prec.title}${partyA.trim() ? ` — ${partyA.trim()}` : ""}`,
        party_a_name: partyA.trim() || null,
        party_b_name: partyB.trim() || null,
        governing_city: city.trim() || "Mumbai",
      });
      toast.show(`Created draft (${res.section_count} sections)`, "success");
      if (onOpenDraft) {
        onOpenDraft(res.matter_id, res.draft_id);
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

  // Precedent detail drill-in
  if (selectedPrecKey) {
    return (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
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
                  <SurfaceCard accentColor={colors.accent}>
                    <SectionRule
                      title="Instantiate Into Draft"
                      icon="document-text-outline"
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
                            gap: 8,
                          }}
                        >
                          <Text
                            style={{
                              flex: 1,
                              color: colors.ink,
                              fontFamily: fonts.sansSemiBold,
                              fontSize: 14,
                            }}
                          >
                            {item.statute_or_regulator}
                          </Text>
                          <Text
                            style={{
                              fontFamily: fonts.monoMedium,
                              fontSize: 11,
                              color: item.mandatory
                                ? colors.warning
                                : colors.muted,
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
                            style={[styles.muted, { fontStyle: "italic" }]}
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
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <RegisterHeader
          testID="screen-knowledge"
          eyebrow="Firm Knowledge Base"
          title="Clause Bank & Precedents"
          subtitle="Approved clauses, Indian corporate precedents, and live market-standard benchmarks"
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
          ]}
        />

        {tab === "clauses" ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <View style={{ flex: 1 }}>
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
                  label="Clause Title"
                  value={clauseTitle}
                  onChangeText={setClauseTitle}
                  placeholder="e.g. Capped Indemnity (100% Contract Value)"
                />
                <FocusedInput
                  label="Category"
                  value={clauseCategory}
                  onChangeText={setClauseCategory}
                  placeholder="indemnification, limitation_of_liability, arbitration..."
                />
                <FocusedInput
                  label="Clause Text"
                  value={clauseText}
                  onChangeText={setClauseText}
                  placeholder="Full legal drafting text..."
                  multiline
                  numberOfLines={4}
                />
                <FocusedInput
                  label="Practice Note (optional)"
                  value={clauseNote}
                  onChangeText={setClauseNote}
                  placeholder="Negotiation fallback guidance"
                  multiline
                  numberOfLines={2}
                />
                <ActionChip
                  label={savingClause ? "Saving..." : "Save to Clause Bank"}
                  icon="checkmark-outline"
                  variant="primary"
                  fullWidth
                  disabled={
                    !clauseTitle.trim() || !clauseText.trim() || savingClause
                  }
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
                              gap: 8,
                            }}
                          >
                            <Text
                              style={{
                                flex: 1,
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
                          }}
                        >
                          <Text
                            style={{
                              fontFamily: fonts.monoMedium,
                              fontSize: 11.5,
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
                          gap: 8,
                        }}
                      >
                        <Text
                          style={{
                            flex: 1,
                            color: colors.ink,
                            fontFamily: fonts.sansSemiBold,
                            fontSize: 15,
                          }}
                        >
                          {m.metric_label}
                        </Text>
                        <Text
                          style={{
                            fontFamily: fonts.monoMedium,
                            fontSize: 12,
                            color: colors.brand,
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
                            }}
                          >
                            <Text style={styles.body}>
                              {d.label}
                              {d.is_market_standard ? " (Market Standard)" : ""}
                            </Text>
                            <Text style={styles.mono}>{d.percentage}%</Text>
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
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
