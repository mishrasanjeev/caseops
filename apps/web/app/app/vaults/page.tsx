"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  Flag,
  FolderLock,
  MessageSquareQuote,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Table2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { enumLabel } from "@/lib/display-labels";
import { saveBlob } from "@/lib/download";
import {
  askVaultQuestion,
  createVault,
  createVaultReviewTable,
  downloadVaultMatrixXlsx,
  getVaultDetail,
  getVaultReviewTableMatrix,
  listVaults,
  listVaultTemplates,
  type ReviewColumnDataType,
  type ReviewColumnDefinition,
  runVaultReviewTable,
  updateVaultCellReview,
  uploadVaultFiles,
  type VaultAskResponse,
  type VaultExtractionCellRecord,
} from "@/lib/api/vaults-knowledge";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";

function riskTone(risk: string | null | undefined): "neutral" | "brand" | "success" | "warning" {
  if (risk === "critical" || risk === "high") return "warning";
  if (risk === "low") return "success";
  if (risk === "medium") return "brand";
  return "neutral";
}

export default function VaultsDiligencePage() {
  const queryClient = useQueryClient();
  const canCreateVault = useCapability("contracts:create");
  const canEditMatrix = useCapability("contracts:edit");
  const canUploadDocs = useCapability("documents:upload");
  const canRunAi = useCapability("ai:generate");

  const [selectedVaultId, setSelectedVaultId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);

  // Create Vault form state
  const [showNewVaultForm, setShowNewVaultForm] = useState(false);
  const [newVaultName, setNewVaultName] = useState("");
  const [newVaultPractice, setNewVaultPractice] = useState("ma_diligence");
  const [newVaultMatterId, setNewVaultMatterId] = useState("");
  const [newVaultDesc, setNewVaultDesc] = useState("");

  // Upload state
  const [folderPath, setFolderPath] = useState("/01_DataRoom");
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);

  // New Review Table + Custom Column Builder state
  const [showNewTableBuilder, setShowNewTableBuilder] = useState(false);
  const [newTableName, setNewTableName] = useState("");
  const [selectedTemplateKey, setSelectedTemplateKey] = useState("ma_spa_sha_diligence");
  const [customColumns, setCustomColumns] = useState<ReviewColumnDefinition[]>([]);
  const [customColLabel, setCustomColLabel] = useState("");
  const [customColType, setCustomColType] = useState<ReviewColumnDataType>("text");
  const [customColPrompt, setCustomColPrompt] = useState("");

  // Cell Inspector reviewer note
  const [reviewerNoteInput, setReviewerNoteInput] = useState("");

  // Ask this Vault drawer state
  const [showAskDrawer, setShowAskDrawer] = useState(false);
  const [vaultQuestion, setVaultQuestion] = useState("");
  const [askAnswer, setAskAnswer] = useState<VaultAskResponse | null>(null);

  const vaultsQuery = useQuery({
    queryKey: ["vaults", "list"],
    queryFn: () => listVaults(),
  });

  const templatesQuery = useQuery({
    queryKey: ["vaults", "templates"],
    queryFn: () => listVaultTemplates(),
  });

  const vaults = vaultsQuery.data?.vaults ?? [];
  const templates = templatesQuery.data?.templates ?? [];

  useEffect(() => {
    if (!selectedVaultId && vaults.length > 0) {
      setSelectedVaultId(vaults[0].id);
    }
  }, [selectedVaultId, vaults]);

  const vaultDetailQuery = useQuery({
    queryKey: ["vaults", "detail", selectedVaultId],
    queryFn: () => getVaultDetail(selectedVaultId!),
    enabled: Boolean(selectedVaultId),
  });

  useEffect(() => {
    const tables = vaultDetailQuery.data?.review_tables ?? [];
    if (tables.length > 0 && (!selectedTableId || !tables.some((t) => t.id === selectedTableId))) {
      setSelectedTableId(tables[0].id);
    } else if (tables.length === 0) {
      setSelectedTableId(null);
    }
  }, [vaultDetailQuery.data?.review_tables, selectedTableId]);

  const matrixQuery = useQuery({
    queryKey: ["vaults", "matrix", selectedVaultId, selectedTableId],
    queryFn: () => getVaultReviewTableMatrix(selectedVaultId!, selectedTableId!),
    enabled: Boolean(selectedVaultId && selectedTableId),
  });

  const cellByDocAndCol = useMemo(() => {
    const map = new Map<string, VaultExtractionCellRecord>();
    for (const c of matrixQuery.data?.cells ?? []) {
      map.set(`${c.vault_document_id}::${c.column_key}`, c);
    }
    return map;
  }, [matrixQuery.data?.cells]);

  const inspectedCell = useMemo(() => {
    if (!selectedCellKey) return null;
    return cellByDocAndCol.get(selectedCellKey) ?? null;
  }, [cellByDocAndCol, selectedCellKey]);

  useEffect(() => {
    setReviewerNoteInput(inspectedCell?.reviewer_note ?? "");
  }, [inspectedCell?.id, inspectedCell?.reviewer_note]);

  const createVaultMut = useMutation({
    mutationFn: () =>
      createVault({
        name: newVaultName.trim(),
        practice_type: newVaultPractice,
        description: newVaultDesc.trim() || null,
        linked_matter_id: newVaultMatterId.trim() || null,
      }),
    onSuccess: (created) => {
      setNewVaultName("");
      setNewVaultDesc("");
      setNewVaultMatterId("");
      setShowNewVaultForm(false);
      setSelectedVaultId(created.id);
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    },
  });

  const uploadMut = useMutation({
    mutationFn: (files: File[]) => uploadVaultFiles(selectedVaultId!, files, folderPath),
    onSuccess: (res) => {
      setUploadStatusMsg(
        `Ingested ${res.uploaded.length} document(s); ${res.deduplicated_skipped.length} SHA-256 duplicate(s) skipped.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["vaults", "detail", selectedVaultId] });
      void queryClient.invalidateQueries({ queryKey: ["vaults", "list"] });
    },
  });

  const createTableMut = useMutation({
    mutationFn: () =>
      createVaultReviewTable(selectedVaultId!, {
        name:
          newTableName.trim() ||
          templates.find((t) => t.template_key === selectedTemplateKey)?.name ||
          "Diligence Matrix",
        template_key: selectedTemplateKey || null,
        custom_columns: customColumns.length > 0 ? customColumns : null,
        auto_run: true,
      }),
    onSuccess: (matrix) => {
      setShowNewTableBuilder(false);
      setNewTableName("");
      setCustomColumns([]);
      setSelectedTableId(matrix.table.id);
      void queryClient.invalidateQueries({ queryKey: ["vaults", "detail", selectedVaultId] });
      void queryClient.invalidateQueries({
        queryKey: ["vaults", "matrix", selectedVaultId, matrix.table.id],
      });
    },
  });

  const runExtractionMut = useMutation({
    mutationFn: () => runVaultReviewTable(selectedVaultId!, selectedTableId!),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["vaults", "matrix", selectedVaultId, selectedTableId],
      });
    },
  });

  const reviewCellMut = useMutation({
    mutationFn: (statusValue: "approved" | "flagged") =>
      updateVaultCellReview(selectedVaultId!, inspectedCell!.id, {
        review_status: statusValue,
        reviewer_note: reviewerNoteInput.trim() || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["vaults", "matrix", selectedVaultId, selectedTableId],
      });
    },
  });

  const askVaultMut = useMutation({
    mutationFn: () => askVaultQuestion(selectedVaultId!, { question: vaultQuestion.trim() }),
    onSuccess: (res) => {
      setAskAnswer(res);
    },
  });

  const handleExportXlsx = async () => {
    if (!selectedVaultId || !selectedTableId) return;
    const { blob } = await downloadVaultMatrixXlsx(selectedVaultId, selectedTableId);
    saveBlob(blob, `vault-review-matrix-${selectedTableId.slice(0, 8)}.xlsx`);
  };

  const handleAddCustomColumn = () => {
    if (!customColLabel.trim() || !customColPrompt.trim()) return;
    const key = customColLabel
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64);
    setCustomColumns((prev) => [
      ...prev,
      {
        key: key || `col_${prev.length + 1}`,
        label: customColLabel.trim(),
        data_type: customColType,
        extraction_instructions: customColPrompt.trim(),
      },
    ]);
    setCustomColLabel("");
    setCustomColPrompt("");
  };

  const activeVault = vaultDetailQuery.data?.vault ?? vaults.find((v) => v.id === selectedVaultId);
  const documents = vaultDetailQuery.data?.documents ?? [];
  const reviewTables = vaultDetailQuery.data?.review_tables ?? [];
  const matrix = matrixQuery.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Phase 3 · Diligence & Bulk Extraction"
        title="CaseOps Vaults & Review Matrices"
        description="Ingest multi-file data rooms and .zip archives with ethical-wall inheritance, run 100% full-document hierarchical Map-Reduce across 15 diligence templates, inspect verbatim page citations, and export styled Excel matrices."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedVaultId ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowAskDrawer((prev) => !prev)}
              >
                <MessageSquareQuote className="h-4 w-4" />
                Ask this Vault
              </Button>
            ) : null}
            {canCreateVault ? (
              <Button
                type="button"
                onClick={() => setShowNewVaultForm((prev) => !prev)}
                data-testid="toggle-new-vault-btn"
              >
                <Plus className="h-4 w-4" />
                New Diligence Vault
              </Button>
            ) : null}
          </div>
        }
      />

      {showNewVaultForm ? (
        <Card boxed>
          <CardHeader>
            <CardTitle>Create Secure Diligence Vault</CardTitle>
            <CardDescription>
              Link to a Matter ID to automatically inherit Matter access controls and Ethical Walls.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-4">
            <Input
              aria-label="Vault name"
              placeholder="Project Falcon — Series C VDR"
              value={newVaultName}
              onChange={(e) => setNewVaultName(e.target.value)}
            />
            <select
              aria-label="Practice type"
              className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={newVaultPractice}
              onChange={(e) => setNewVaultPractice(e.target.value)}
            >
              <option value="ma_diligence">M&amp;A / PE Diligence</option>
              <option value="real_estate">Real Estate &amp; Leasing</option>
              <option value="banking_finance">Banking &amp; Credit Facilities</option>
              <option value="technology_commercial">Enterprise SaaS &amp; MSA</option>
              <option value="privacy_cyber">DPDP 2023 &amp; Vendor Risk</option>
              <option value="litigation">Litigation Exhibit Bundle</option>
            </select>
            <Input
              aria-label="Optional linked matter ID"
              placeholder="Linked Matter UUID (optional)"
              value={newVaultMatterId}
              onChange={(e) => setNewVaultMatterId(e.target.value)}
            />
            <div className="flex items-center gap-2">
              <Button
                type="button"
                disabled={!newVaultName.trim() || createVaultMut.isPending}
                onClick={() => createVaultMut.mutate()}
              >
                Create Vault
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowNewVaultForm(false)}
              >
                Cancel
              </Button>
            </div>
            <div className="md:col-span-4">
              <Input
                aria-label="Vault description"
                placeholder="Scope notes, target entity, and diligence cut-off instructions..."
                value={newVaultDesc}
                onChange={(e) => setNewVaultDesc(e.target.value)}
              />
            </div>
          </CardContent>
        </Card>
      ) : null}

      {vaultsQuery.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : vaultsQuery.isError ? (
        <QueryErrorState
          title="Could not load workspace Vaults"
          error={vaultsQuery.error}
          onRetry={() => void vaultsQuery.refetch()}
        />
      ) : vaults.length === 0 ? (
        <EmptyState
          icon={FolderLock}
          title="No diligence Vaults yet"
          description="Create a Vault to upload multi-document .zip data rooms and run 15-template structured extraction matrices."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Rail: Vault Switcher & Bulk Uploader */}
          <div className="flex flex-col gap-4 lg:col-span-3">
            <Card boxed>
              <CardHeader>
                <CardTitle>Workspace Vaults ({vaults.length})</CardTitle>
                <CardDescription>Tenant-isolated &amp; ethical-wall fenced</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {vaults.map((v) => {
                  const isSelected = v.id === selectedVaultId;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedVaultId(v.id);
                        setSelectedCellKey(null);
                      }}
                      className={`flex flex-col gap-1 rounded-md border p-2.5 text-left transition ${
                        isSelected
                          ? "border-[var(--color-ink)] bg-[var(--color-bg-2)]"
                          : "border-[var(--color-line)] hover:border-[var(--color-ink-3)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--color-brand-700)]">
                          {v.vault_code}
                        </span>
                        <Badge tone="neutral">{v.document_count} docs</Badge>
                      </div>
                      <span className="text-sm font-semibold text-[var(--color-ink)]">
                        {v.name}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--color-mute)]">
                        <span>{formatLegalDate(v.created_at)}</span>
                        {v.linked_matter_id ? (
                          <Badge tone="brand">
                            <ShieldCheck className="h-3 w-3" />
                            {v.linked_matter_code ?? "Matter-Linked"}
                          </Badge>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </CardContent>
            </Card>

            {activeVault && canUploadDocs ? (
              <Card boxed>
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <FileArchive className="h-4 w-4" />
                    Bulk File &amp; .ZIP Ingest
                  </CardTitle>
                  <CardDescription>
                    Supports .pdf, .docx, .txt, .md, .csv, and nested .zip folders with SHA-256 dedup.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2.5">
                  <Input
                    aria-label="Target folder path"
                    value={folderPath}
                    onChange={(e) => setFolderPath(e.target.value)}
                    placeholder="/01_Corporate"
                  />
                  <input
                    aria-label="Upload Vault files"
                    type="file"
                    multiple
                    accept=".pdf,.docx,.txt,.md,.csv,.zip"
                    className="text-xs"
                    onChange={(e) => {
                      const list = e.target.files ? Array.from(e.target.files) : [];
                      if (list.length > 0) {
                        uploadMut.mutate(list);
                      }
                    }}
                  />
                  {uploadStatusMsg ? (
                    <p className="text-xs text-green-800">{uploadStatusMsg}</p>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            <Card boxed>
              <CardHeader>
                <CardTitle>Vault Documents ({documents.length})</CardTitle>
              </CardHeader>
              <CardContent className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
                {documents.length === 0 ? (
                  <p className="text-xs text-[var(--color-mute)]">
                    Upload agreements or a .zip bundle to populate this Vault.
                  </p>
                ) : (
                  documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex flex-col rounded border border-[var(--color-line)] px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-[var(--color-ink)]">
                          {doc.filename}
                        </span>
                        <Badge tone="neutral">{enumLabel(doc.doc_classification ?? "other")}</Badge>
                      </div>
                      <span className="text-[11px] text-[var(--color-mute)]">
                        {doc.folder_path} · {doc.page_count}p · {doc.char_count.toLocaleString()} chars
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Main Matrix & Split Citation Inspector */}
          <div className="flex flex-col gap-4 lg:col-span-9">
            {showAskDrawer && activeVault ? (
              <Card boxed>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4" />
                    Ask this Vault — Grounded Multi-Document Q&amp;A
                  </CardTitle>
                  <CardDescription>
                    Scans 100% of every document in {activeVault.name} and cites [Filename, Page N].
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex gap-2">
                    <Input
                      aria-label="Ask Vault question"
                      placeholder="e.g., Which agreements require prior written consent upon Change of Control or cap indemnity below 25%?"
                      value={vaultQuestion}
                      onChange={(e) => setVaultQuestion(e.target.value)}
                    />
                    <Button
                      type="button"
                      disabled={!vaultQuestion.trim() || !canRunAi || askVaultMut.isPending}
                      onClick={() => askVaultMut.mutate()}
                    >
                      Ask Vault
                    </Button>
                  </div>
                  {askAnswer ? (
                    <div className="flex flex-col gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <p className="whitespace-pre-line text-sm text-[var(--color-ink)]">
                        {askAnswer.answer}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {askAnswer.citations.map((cit, i) => (
                          <div
                            key={`${cit.document_id}-${cit.page_number}-${i}`}
                            className="rounded border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-semibold text-[var(--color-brand-700)]">
                              {cit.citation_tag}
                            </span>{" "}
                            <span className="text-[var(--color-mute)]">
                              ({cit.section_heading ?? "Clause"})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            {/* Review Table Selector & 15-Template Builder */}
            <Card boxed>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Table2 className="h-4 w-4" />
                      Diligence Review Matrix
                    </CardTitle>
                    <CardDescription>
                      15 built-in legal templates + custom typed extraction columns · Zero 30k-char truncation
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {reviewTables.length > 0 ? (
                      <select
                        aria-label="Select review table"
                        className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                        value={selectedTableId ?? ""}
                        onChange={(e) => {
                          setSelectedTableId(e.target.value);
                          setSelectedCellKey(null);
                        }}
                      >
                        {reviewTables.map((rt) => (
                          <option key={rt.id} value={rt.id}>
                            {rt.name} ({rt.columns.length} cols)
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {canEditMatrix ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setShowNewTableBuilder((prev) => !prev)}
                        data-testid="new-review-table-btn"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New Review Table
                      </Button>
                    ) : null}
                    {selectedTableId && canRunAi ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={runExtractionMut.isPending}
                        onClick={() => runExtractionMut.mutate()}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Run Full Map-Reduce
                      </Button>
                    ) : null}
                    {selectedTableId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleExportXlsx()}
                        data-testid="export-xlsx-btn"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export .xlsx Matrix
                      </Button>
                    ) : null}
                  </div>
                </div>
              </CardHeader>

              {showNewTableBuilder ? (
                <CardContent className="flex flex-col gap-3 border-b border-[var(--color-line)] bg-[var(--color-bg-2)]">
                  <div className="grid gap-3 md:grid-cols-3">
                    <Input
                      aria-label="Review table name"
                      placeholder="Series C SPA & SHA Risk Matrix"
                      value={newTableName}
                      onChange={(e) => setNewTableName(e.target.value)}
                    />
                    <select
                      aria-label="Diligence template"
                      className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm md:col-span-2"
                      value={selectedTemplateKey}
                      onChange={(e) => setSelectedTemplateKey(e.target.value)}
                    >
                      <option value="">Custom Columns Only</option>
                      {templates.map((tpl) => (
                        <option key={tpl.template_key} value={tpl.template_key}>
                          {tpl.name} ({tpl.columns.length} columns)
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Custom Column Builder */}
                  <div className="grid gap-2 rounded-md border border-[var(--color-line)] bg-white p-3 md:grid-cols-4">
                    <Input
                      aria-label="Custom column label"
                      placeholder="Custom column (e.g. Specific Tax Escrow)"
                      value={customColLabel}
                      onChange={(e) => setCustomColLabel(e.target.value)}
                    />
                    <select
                      aria-label="Custom column type"
                      className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                      value={customColType}
                      onChange={(e) => setCustomColType(e.target.value as ReviewColumnDataType)}
                    >
                      <option value="text">Text Summary</option>
                      <option value="boolean">Yes / No Boolean</option>
                      <option value="currency">Currency / Cap %</option>
                      <option value="date">Date / Duration</option>
                      <option value="risk_rating">Risk Rating</option>
                    </select>
                    <Input
                      aria-label="Custom extraction instructions"
                      placeholder="Extraction prompt & risk triggers..."
                      value={customColPrompt}
                      onChange={(e) => setCustomColPrompt(e.target.value)}
                    />
                    <Button type="button" variant="outline" onClick={handleAddCustomColumn}>
                      Add Custom Column
                    </Button>
                  </div>

                  {customColumns.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {customColumns.map((cc) => (
                        <Badge key={cc.key} tone="brand">
                          + {cc.label} ({enumLabel(cc.data_type)})
                        </Badge>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setShowNewTableBuilder(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      disabled={createTableMut.isPending}
                      onClick={() => createTableMut.mutate()}
                    >
                      Create &amp; Run Extraction
                    </Button>
                  </div>
                </CardContent>
              ) : null}

              <CardContent className="flex flex-col gap-4">
                {matrix ? (
                  <>
                    {/* Summary Bar */}
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--color-mute)]">
                      <Badge tone="brand">
                        Indexed: {matrix.summary_stats.total_char_indexed.toLocaleString()} chars (100% coverage)
                      </Badge>
                      <Badge tone="success">
                        Approved: {matrix.summary_stats.approved_cells}
                      </Badge>
                      <Badge tone="warning">
                        High/Critical Risk: {matrix.summary_stats.high_risk_cells}
                      </Badge>
                      <Badge tone="neutral">
                        Flagged: {matrix.summary_stats.flagged_cells} · Pending:{" "}
                        {matrix.summary_stats.pending_cells}
                      </Badge>
                    </div>

                    {/* Scrollable Documents x Columns Matrix + Split Cell Inspector */}
                    <div className="grid gap-4 xl:grid-cols-12">
                      <div
                        className={`overflow-x-auto rounded-md border border-[var(--color-line)] ${
                          inspectedCell ? "xl:col-span-8" : "xl:col-span-12"
                        }`}
                      >
                        <table className="min-w-full divide-y divide-[var(--color-line)] text-left text-xs">
                          <thead className="bg-[var(--color-bg-2)]">
                            <tr>
                              <th className="sticky left-0 z-10 bg-[var(--color-bg-2)] px-3 py-2.5 font-semibold text-[var(--color-ink)]">
                                Document
                              </th>
                              {matrix.table.columns.map((col) => (
                                <th
                                  key={col.key}
                                  className="min-w-[220px] px-3 py-2.5 font-semibold text-[var(--color-ink)]"
                                >
                                  <div>{col.label}</div>
                                  <span className="font-mono text-[10px] font-normal uppercase text-[var(--color-mute)]">
                                    {enumLabel(col.data_type)}
                                  </span>
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--color-line)] bg-white">
                            {matrix.documents.map((doc) => (
                              <tr key={doc.id}>
                                <td className="sticky left-0 z-10 max-w-[220px] border-r border-[var(--color-line)] bg-white px-3 py-2.5 align-top">
                                  <div className="truncate font-semibold text-[var(--color-ink)]">
                                    {doc.filename}
                                  </div>
                                  <div className="text-[11px] text-[var(--color-mute)]">
                                    {doc.page_count} pages · {doc.char_count.toLocaleString()} chars
                                  </div>
                                </td>
                                {matrix.table.columns.map((col) => {
                                  const mapKey = `${doc.id}::${col.key}`;
                                  const cell = cellByDocAndCol.get(mapKey);
                                  const active = selectedCellKey === mapKey;
                                  return (
                                    <td
                                      key={col.key}
                                      onClick={() => cell && setSelectedCellKey(mapKey)}
                                      className={`cursor-pointer px-3 py-2.5 align-top transition ${
                                        active
                                          ? "bg-[var(--color-brand-50)] ring-1 ring-inset ring-[var(--color-brand-500)]"
                                          : "hover:bg-[var(--color-bg-2)]"
                                      }`}
                                    >
                                      {cell ? (
                                        <div className="flex flex-col gap-1.5">
                                          <span className="line-clamp-3 text-[var(--color-ink)]">
                                            {cell.extracted_value ?? "—"}
                                          </span>
                                          <div className="flex flex-wrap items-center gap-1">
                                            {cell.risk_level ? (
                                              <Badge tone={riskTone(cell.risk_level)}>
                                                {enumLabel(cell.risk_level)}
                                              </Badge>
                                            ) : null}
                                            {cell.page_number ? (
                                              <Badge tone="neutral">p. {cell.page_number}</Badge>
                                            ) : null}
                                            {cell.review_status === "approved" ? (
                                              <CheckCircle2
                                                aria-label="Approved cell"
                                                className="h-3.5 w-3.5 text-green-700"
                                              />
                                            ) : cell.review_status === "flagged" ? (
                                              <AlertTriangle
                                                aria-label="Flagged cell"
                                                className="h-3.5 w-3.5 text-amber-700"
                                              />
                                            ) : null}
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-[var(--color-mute)]">Not run</span>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Split-Screen Cell Citation & Page Inspector */}
                      {inspectedCell ? (
                        <div
                          className="flex flex-col gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 xl:col-span-4"
                          data-testid="cell-citation-inspector"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-mute)]">
                                Cell Citation &amp; Page Inspector
                              </span>
                              <h4 className="text-sm font-semibold text-[var(--color-ink)]">
                                {matrix.table.columns.find((c) => c.key === inspectedCell.column_key)
                                  ?.label ?? inspectedCell.column_key}
                              </h4>
                            </div>
                            <Badge tone={riskTone(inspectedCell.risk_level)}>
                              {enumLabel(inspectedCell.risk_level ?? "low")} ·{" "}
                              {inspectedCell.confidence}% conf
                            </Badge>
                          </div>

                          <div className="text-xs text-[var(--color-mute)]">
                            <strong>Page {inspectedCell.page_number ?? "—"}</strong> ·{" "}
                            {inspectedCell.section_heading ?? "Operative Clause"}
                          </div>

                          <div className="rounded border border-[var(--color-line)] bg-white p-2.5 text-xs">
                            <div className="mb-1 font-semibold text-[var(--color-ink)]">
                              Extracted Synthesis
                            </div>
                            <p className="text-[var(--color-ink-2)]">
                              {inspectedCell.extracted_value}
                            </p>
                          </div>

                          <div className="rounded border border-[var(--color-line)] bg-white p-2.5 text-xs">
                            <div className="mb-1 font-semibold text-[var(--color-ink)]">
                              Verified Verbatim Quote
                            </div>
                            <blockquote className="border-l-2 border-[var(--color-brand-500)] pl-2.5 italic text-[var(--color-ink-2)]">
                              &ldquo;{inspectedCell.verbatim_quote ?? "No verbatim quote available."}&rdquo;
                            </blockquote>
                          </div>

                          <Textarea
                            aria-label="Reviewer note"
                            placeholder="Add partner/associate diligence sign-off note..."
                            value={reviewerNoteInput}
                            onChange={(e) => setReviewerNoteInput(e.target.value)}
                          />

                          {canEditMatrix ? (
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                disabled={reviewCellMut.isPending}
                                onClick={() => reviewCellMut.mutate("approved")}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Approve Cell
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={reviewCellMut.isPending}
                                onClick={() => reviewCellMut.mutate("flagged")}
                              >
                                <Flag className="h-3.5 w-3.5" />
                                Flag Risk
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <EmptyState
                    icon={FileSpreadsheet}
                    title="No Review Table selected"
                    description="Choose one of the 15 built-in diligence templates or build custom extraction columns to generate your review matrix."
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
