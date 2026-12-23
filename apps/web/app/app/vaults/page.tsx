"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileArchive,
  FileCheck2,
  FileSpreadsheet,
  Flag,
  FolderInput,
  FolderLock,
  Loader2,
  MessageSquareQuote,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { MatterName, MatterPicker } from "@/components/app/MatterPicker";
import {
  PaginatedSerifReader,
  SourceVerificationDrawer,
  type SourceVerificationTarget,
} from "@/components/research/SourceVerificationDrawer";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchMatterAttachmentBlob,
  fetchMatterWorkspace,
} from "@/lib/api/endpoints";
import {
  askVaultQuestion,
  createVault,
  createVaultReviewTable,
  deleteVault,
  downloadVaultMatrixXlsx,
  getVaultDetail,
  getVaultDocumentDetail,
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
  type VaultRecord,
  type VaultUploadResponse,
} from "@/lib/api/vaults-knowledge";
import type { WorkspaceAttachment } from "@/lib/api/workspace-types";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import { saveBlob } from "@/lib/download";
import { meaningfulTextError } from "@/lib/field-validation";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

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

  const [urlParams, setUrlParams] = useUrlQueryParams({
    vault: "",
    table: "",
    cell: "",
    doc: "",
    page: "",
    view: "",
  });

  const [selectedVaultId, setSelectedVaultId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);
  const hydratedUrlVaultRef = useRef("");
  const hydratedUrlTableRef = useRef("");
  const hydratedUrlCellRef = useRef("");
  const [verificationTarget, setVerificationTarget] =
    useState<SourceVerificationTarget | null>(null);
  const [fullPageNumber, setFullPageNumber] = useState<number>(() => {
    const parsed = Number.parseInt(urlParams.page || "1", 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
  });

  useEffect(() => {
    const parsed = Number.parseInt(urlParams.page || "1", 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      setFullPageNumber(parsed);
    }
  }, [urlParams.page, urlParams.doc]);

  const extractionAbortRef = useRef<AbortController | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      extractionAbortRef.current?.abort();
      askAbortRef.current?.abort();
    };
  }, []);

  // Create Vault form state
  const [showNewVaultForm, setShowNewVaultForm] = useState(false);
  const [newVaultName, setNewVaultName] = useState("");
  const [newVaultPractice, setNewVaultPractice] = useState("ma_diligence");
  const [newVaultMatterId, setNewVaultMatterId] = useState("");
  const [newVaultDesc, setNewVaultDesc] = useState("");
  const [vaultNameError, setVaultNameError] = useState<string | null>(null);
  const [vaultDescError, setVaultDescError] = useState<string | null>(null);
  const [deletingVault, setDeletingVault] = useState<VaultRecord | null>(null);

  // Upload & Import from Matter state
  const [folderPath, setFolderPath] = useState("/01_DataRoom");
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);
  const [showImportFromMatter, setShowImportFromMatter] = useState(false);
  const [importMatterId, setImportMatterId] = useState("");
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<string[]>([]);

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
    if (vaults.length === 0) return;
    if (urlParams.vault && hydratedUrlVaultRef.current !== urlParams.vault) {
      const matched = vaults.find((v) => v.id === urlParams.vault);
      if (matched) {
        hydratedUrlVaultRef.current = matched.id;
        if (matched.id !== selectedVaultId) {
          setSelectedVaultId(matched.id);
        }
        return;
      }
    }
    if (!selectedVaultId) {
      setSelectedVaultId(vaults[0].id);
    }
  }, [selectedVaultId, urlParams.vault, vaults]);

  const vaultDetailQuery = useQuery({
    queryKey: ["vaults", "detail", selectedVaultId],
    queryFn: () => getVaultDetail(selectedVaultId!),
    enabled: Boolean(selectedVaultId),
  });

  const activeVault = vaultDetailQuery.data?.vault ?? vaults.find((v) => v.id === selectedVaultId);

  useEffect(() => {
    setImportMatterId(activeVault?.linked_matter_id ?? "");
    setSelectedAttachmentIds([]);
  }, [activeVault?.id, activeVault?.linked_matter_id]);

  const importWorkspaceQuery = useQuery({
    queryKey: ["matters", importMatterId, "workspace", "vault-import"],
    queryFn: async () =>
      (await fetchMatterWorkspace(importMatterId)) as {
        attachments?: WorkspaceAttachment[];
      } | null,
    enabled: showImportFromMatter && Boolean(importMatterId),
  });

  const matterAttachments = useMemo(
    () => importWorkspaceQuery.data?.attachments ?? [],
    [importWorkspaceQuery.data?.attachments],
  );

  useEffect(() => {
    const tables = vaultDetailQuery.data?.review_tables ?? [];
    if (tables.length === 0) {
      if (vaultDetailQuery.isSuccess && selectedTableId !== null) {
        setSelectedTableId(null);
      }
      return;
    }
    if (urlParams.table && hydratedUrlTableRef.current !== urlParams.table) {
      const matched = tables.find((t) => t.id === urlParams.table);
      if (matched) {
        hydratedUrlTableRef.current = matched.id;
        if (matched.id !== selectedTableId) {
          setSelectedTableId(matched.id);
        }
        return;
      }
    }
    if (
      !selectedTableId ||
      (!tables.some((t) => t.id === selectedTableId) &&
        hydratedUrlTableRef.current !== selectedTableId)
    ) {
      setSelectedTableId(tables[0].id);
    }
  }, [vaultDetailQuery.data?.review_tables, vaultDetailQuery.isSuccess, selectedTableId, urlParams.table]);

  const matrixQuery = useQuery({
    queryKey: ["vaults", "matrix", selectedVaultId, selectedTableId],
    queryFn: () => getVaultReviewTableMatrix(selectedVaultId!, selectedTableId!),
    enabled: Boolean(selectedVaultId && selectedTableId),
  });

  useEffect(() => {
    const cells = matrixQuery.data?.cells ?? [];
    if (!urlParams.cell || cells.length === 0) return;
    if (hydratedUrlCellRef.current === urlParams.cell) return;
    const matched = cells.find(
      (c) => c.id === urlParams.cell || `${c.vault_document_id}::${c.column_key}` === urlParams.cell,
    );
    if (matched) {
      hydratedUrlCellRef.current = matched.id;
      setSelectedCellKey(matched.id);
    }
  }, [matrixQuery.data?.cells, urlParams.cell]);

  const cellByDocAndCol = useMemo(() => {
    const map = new Map<string, VaultExtractionCellRecord>();
    for (const c of matrixQuery.data?.cells ?? []) {
      map.set(`${c.vault_document_id}::${c.column_key}`, c);
    }
    return map;
  }, [matrixQuery.data?.cells]);

  const inspectedCell = useMemo(() => {
    if (!selectedCellKey) return null;
    const direct = cellByDocAndCol.get(selectedCellKey);
    if (direct) return direct;
    return (matrixQuery.data?.cells ?? []).find((c) => c.id === selectedCellKey) ?? null;
  }, [cellByDocAndCol, matrixQuery.data?.cells, selectedCellKey]);

  useEffect(() => {
    setReviewerNoteInput(inspectedCell?.reviewer_note ?? "");
  }, [inspectedCell?.id, inspectedCell?.reviewer_note]);

  const handleUploadResponse = (res: VaultUploadResponse) => {
    setUploadStatusMsg(
      `Ingested ${res.uploaded.length} document(s); ${res.deduplicated_skipped.length} SHA-256 duplicate(s) skipped.`,
    );
    if ((res.rejected?.length ?? 0) > 0) {
      toast.warning(
        `${res.rejected.length} file(s) rejected during Vault upload: ${res.rejected
          .map((item) => item.filename)
          .join(", ")}`,
      );
    }
    void queryClient.invalidateQueries({ queryKey: ["vaults", "detail", selectedVaultId] });
    void queryClient.invalidateQueries({ queryKey: ["vaults", "list"] });
  };

  const isFullPageDocView = Boolean(
    urlParams.view === "full" && urlParams.doc && (selectedVaultId || urlParams.vault),
  );
  const fullPageVaultId = selectedVaultId || urlParams.vault || null;

  const fullPageDocQuery = useQuery({
    queryKey: ["vaults", "full-page-doc", fullPageVaultId, urlParams.doc],
    queryFn: () => getVaultDocumentDetail(fullPageVaultId!, urlParams.doc),
    enabled: isFullPageDocView && Boolean(fullPageVaultId && urlParams.doc),
  });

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
      setVaultNameError(null);
      setVaultDescError(null);
      setShowNewVaultForm(false);
      hydratedUrlVaultRef.current = created.id;
      hydratedUrlTableRef.current = "";
      hydratedUrlCellRef.current = "";
      setSelectedVaultId(created.id);
      setSelectedTableId(null);
      setSelectedCellKey(null);
      setUrlParams({ vault: created.id, table: "", cell: "", doc: "", page: "", view: "" });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not create diligence Vault.");
      setVaultNameError(msg);
      toast.error(msg);
    },
  });

  const deleteVaultMut = useMutation({
    mutationFn: (vaultId: string) => deleteVault(vaultId),
    onSuccess: async (res) => {
      const remaining = vaults.filter((v) => v.id !== res.vault_id);
      const nextVault = remaining[0] ?? null;
      setDeletingVault(null);
      hydratedUrlVaultRef.current = nextVault?.id ?? "";
      hydratedUrlTableRef.current = "";
      hydratedUrlCellRef.current = "";
      setSelectedVaultId(nextVault?.id ?? null);
      setSelectedTableId(null);
      setSelectedCellKey(null);
      setAskAnswer(null);
      setUrlParams({
        vault: nextVault?.id ?? "",
        table: "",
        cell: "",
        doc: "",
        page: "",
        view: "",
      });
      await queryClient.invalidateQueries({ queryKey: ["vaults"] });
      toast.success(`Vault "${res.vault_name}" deleted. Linked Matter and audit trail preserved.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not delete diligence Vault."));
    },
  });

  const handleSubmitNewVault = () => {
    const nameErr = meaningfulTextError(newVaultName, "Vault name", {
      required: true,
      minLength: 3,
      maxLength: 255,
      allowMultiline: false,
    });
    const descErr = newVaultDesc.trim()
      ? meaningfulTextError(newVaultDesc, "Vault description", {
          required: false,
          minLength: 3,
          maxLength: 2000,
          allowMultiline: true,
        })
      : null;
    setVaultNameError(nameErr);
    setVaultDescError(descErr);
    if (nameErr || descErr) return;
    createVaultMut.mutate();
  };

  const uploadMut = useMutation({
    mutationFn: (files: File[]) => uploadVaultFiles(selectedVaultId!, files, folderPath),
    onSuccess: (res) => {
      handleUploadResponse(res);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not upload files to Vault."));
    },
  });

  const importMatterAttachmentsMut = useMutation({
    mutationFn: async () => {
      if (!selectedVaultId || !importMatterId) {
        throw new Error("Select a Matter and at least one document to import.");
      }
      const chosen = matterAttachments.filter((att) => selectedAttachmentIds.includes(att.id));
      const files = await Promise.all(
        chosen.map(async (att) => {
          const blob = await fetchMatterAttachmentBlob({
            matterId: importMatterId,
            attachmentId: att.id,
          });
          const filename = att.original_filename || att.filename || `attachment-${att.id}`;
          return new File([blob], filename, {
            type: att.content_type || att.mime_type || "application/octet-stream",
          });
        }),
      );
      return uploadVaultFiles(selectedVaultId, files, folderPath);
    },
    onSuccess: (res) => {
      setSelectedAttachmentIds([]);
      handleUploadResponse(res);
      toast.success(`Imported ${res.uploaded.length} document(s) from Matter.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not import documents from Matter."));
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
      hydratedUrlTableRef.current = matrix.table.id;
      hydratedUrlCellRef.current = "";
      setSelectedTableId(matrix.table.id);
      setSelectedCellKey(null);
      setUrlParams({
        vault: selectedVaultId ?? "",
        table: matrix.table.id,
        cell: "",
      });
      void queryClient.invalidateQueries({ queryKey: ["vaults", "detail", selectedVaultId] });
      void queryClient.invalidateQueries({
        queryKey: ["vaults", "matrix", selectedVaultId, matrix.table.id],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not create review table."));
    },
  });

  const runExtractionMut = useMutation({
    mutationFn: async () => {
      extractionAbortRef.current?.abort();
      const controller = new AbortController();
      extractionAbortRef.current = controller;
      return runVaultReviewTable(selectedVaultId!, selectedTableId!, {
        signal: controller.signal,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["vaults", "matrix", selectedVaultId, selectedTableId],
      });
    },
    onError: (err) => {
      if (isAbortError(err) || extractionAbortRef.current?.signal.aborted) {
        return;
      }
      toast.error(apiErrorMessage(err, "Could not run review table extraction."));
    },
    onSettled: () => {
      extractionAbortRef.current = null;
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
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update cell review status."));
    },
  });

  const askVaultMut = useMutation({
    mutationFn: async () => {
      askAbortRef.current?.abort();
      const controller = new AbortController();
      askAbortRef.current = controller;
      return askVaultQuestion(
        selectedVaultId!,
        { question: vaultQuestion.trim() },
        { signal: controller.signal },
      );
    },
    onSuccess: (res) => {
      setAskAnswer(res);
    },
    onError: (err) => {
      if (isAbortError(err) || askAbortRef.current?.signal.aborted) {
        return;
      }
      toast.error(apiErrorMessage(err, "Could not run Vault Q&A."));
    },
    onSettled: () => {
      askAbortRef.current = null;
    },
  });

  const handleExportXlsx = async () => {
    if (!selectedVaultId || !selectedTableId) return;
    try {
      const { blob } = await downloadVaultMatrixXlsx(selectedVaultId, selectedTableId);
      saveBlob(blob, `vault-review-matrix-${selectedTableId.slice(0, 8)}.xlsx`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not export Excel review matrix."));
    }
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

  const documents = vaultDetailQuery.data?.documents ?? [];
  const reviewTables = vaultDetailQuery.data?.review_tables ?? [];
  const matrix = matrixQuery.data;

  if (isFullPageDocView) {
    const fullDoc = fullPageDocQuery.data;
    const fullPages = (fullDoc?.pages ?? []).map((p) => ({
      pageNumber: p.page_number,
      text: p.text,
    }));
    return (
      <div
        className="flex h-[calc(100vh-8rem)] min-h-[540px] flex-col gap-4"
        data-testid="vault-full-page-reader"
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line)] pb-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--color-mute)]">
              Vault source document · Full page view
            </p>
            <h1 className="truncate text-lg font-semibold text-[var(--color-ink)]">
              {fullDoc?.filename ?? "Source document"}
            </h1>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="vault-full-page-back"
            onClick={() =>
              setUrlParams({
                vault: fullPageVaultId ?? "",
                table: urlParams.table,
                cell: urlParams.cell,
                doc: "",
                page: "",
                view: "",
              })
            }
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back to Vault
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)]">
          {fullPageDocQuery.isPending ? (
            <div className="flex items-center gap-2 p-6 text-sm text-[var(--color-mute)]">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Loading full document…
            </div>
          ) : fullPageDocQuery.isError ? (
            <div className="p-6">
              <QueryErrorState
                title="Could not load vault document"
                error={fullPageDocQuery.error}
                onRetry={() => void fullPageDocQuery.refetch()}
              />
            </div>
          ) : fullPages.length === 0 ? (
            <p className="p-6 text-sm text-[var(--color-mute)]">
              No extracted text pages are available for this document yet.
            </p>
          ) : (
            <PaginatedSerifReader
              pages={fullPages}
              activePage={fullPageNumber}
              onPageChange={(nextPage) => {
                setFullPageNumber(nextPage);
                setUrlParams({
                  vault: fullPageVaultId ?? "",
                  doc: urlParams.doc,
                  page: String(nextPage),
                  view: "full",
                });
              }}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Diligence & Bulk Extraction"
        title="CaseOps Vaults & review matrices"
        description="Ingest multi-file data rooms and .zip archives with ethical-wall inheritance, run 100% full-document extraction across 15 diligence templates, inspect verbatim page citations, and export styled Excel matrices."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedVaultId ? (
              <Button
                type="button"
                variant="outline"
                aria-pressed={showAskDrawer}
                onClick={() => setShowAskDrawer((prev) => !prev)}
              >
                <MessageSquareQuote className="h-4 w-4" />
                Ask this vault
              </Button>
            ) : null}
            {canCreateVault ? (
              <Button
                type="button"
                aria-pressed={showNewVaultForm}
                onClick={() => setShowNewVaultForm((prev) => !prev)}
                data-testid="toggle-new-vault-btn"
              >
                <Plus className="h-4 w-4" />
                New diligence vault
              </Button>
            ) : null}
          </div>
        }
      />

      {showNewVaultForm ? (
        <Card boxed>
          <CardHeader>
            <CardTitle>Create secure diligence vault</CardTitle>
            <CardDescription>
              Link to a Matter to automatically inherit Matter access controls and ethical walls.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Input
                aria-label="Vault name"
                aria-invalid={Boolean(vaultNameError)}
                placeholder="Project Falcon — Series C VDR"
                value={newVaultName}
                onChange={(e) => {
                  setNewVaultName(e.target.value);
                  if (vaultNameError) setVaultNameError(null);
                }}
                data-testid="new-vault-name-input"
              />
              {vaultNameError ? (
                <p
                  role="alert"
                  className="text-xs text-[var(--color-danger-text)]"
                  data-testid="new-vault-name-error"
                >
                  {vaultNameError}
                </p>
              ) : null}
            </div>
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
            <div className="md:col-span-2">
              <MatterPicker
                id="new-vault-matter"
                label="Linked Matter (optional)"
                emptyOptionLabel="No linked Matter"
                value={newVaultMatterId}
                onChange={(id) => {
                  setNewVaultMatterId(id);
                  if (vaultNameError) setVaultNameError(null);
                }}
              />
            </div>
            <div className="flex flex-col gap-1 md:col-span-2">
              <Input
                aria-label="Vault description"
                aria-invalid={Boolean(vaultDescError)}
                placeholder="Scope notes, target entity, and diligence cut-off instructions..."
                value={newVaultDesc}
                onChange={(e) => {
                  setNewVaultDesc(e.target.value);
                  if (vaultDescError) setVaultDescError(null);
                }}
                data-testid="new-vault-desc-input"
              />
              {vaultDescError ? (
                <p
                  role="alert"
                  className="text-xs text-[var(--color-danger-text)]"
                  data-testid="new-vault-desc-error"
                >
                  {vaultDescError}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-2 md:col-span-2">
              <Button
                type="button"
                disabled={createVaultMut.isPending}
                onClick={handleSubmitNewVault}
                data-testid="create-vault-submit-btn"
              >
                Create vault
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setShowNewVaultForm(false);
                  setVaultNameError(null);
                  setVaultDescError(null);
                }}
              >
                Cancel
              </Button>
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
          title="Could not load workspace vaults"
          error={vaultsQuery.error}
          onRetry={() => void vaultsQuery.refetch()}
        />
      ) : vaults.length === 0 ? (
        <EmptyState
          icon={FolderLock}
          title="No diligence vaults yet"
          description="Create a vault to upload multi-document .zip data rooms and run 15-template structured extraction matrices."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Rail: Vault Switcher & Bulk Uploader */}
          <div className="flex flex-col gap-4 lg:col-span-3">
            <Card boxed>
              <CardHeader>
                <CardTitle>Workspace vaults ({vaults.length})</CardTitle>
                <CardDescription>Tenant-isolated &amp; ethical-wall fenced</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {vaults.map((v) => {
                  const isSelected = v.id === selectedVaultId;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        hydratedUrlVaultRef.current = v.id;
                        hydratedUrlTableRef.current = "";
                        hydratedUrlCellRef.current = "";
                        setSelectedVaultId(v.id);
                        setSelectedTableId(null);
                        setSelectedCellKey(null);
                        setUrlParams({ vault: v.id, table: "", cell: "", doc: "", page: "", view: "" });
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
                            {v.linked_matter_code ?? "Matter-linked"}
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-1.5">
                      <FileArchive className="h-4 w-4" />
                      Bulk file &amp; .zip ingest
                    </CardTitle>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-pressed={showImportFromMatter}
                      data-testid="toggle-import-from-matter-btn"
                      onClick={() => setShowImportFromMatter((prev) => !prev)}
                    >
                      <FolderInput className="h-3.5 w-3.5" />
                      Import from Matter
                    </Button>
                  </div>
                  <CardDescription>
                    Supports .pdf, .docx, .txt, .md, .csv, and nested .zip folders with SHA-256 deduplication.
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

                  {showImportFromMatter ? (
                    <div
                      className="flex flex-col gap-2.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                      data-testid="import-from-matter-panel"
                    >
                      <MatterPicker
                        id="vault-import-matter"
                        label="Source Matter"
                        emptyOptionLabel="Select a Matter"
                        value={importMatterId}
                        onChange={(id) => {
                          setImportMatterId(id);
                          setSelectedAttachmentIds([]);
                        }}
                      />
                      {importMatterId ? (
                        importWorkspaceQuery.isPending ? (
                          <p className="text-xs text-[var(--color-mute)]">
                            Loading Matter documents…
                          </p>
                        ) : importWorkspaceQuery.isError ? (
                          <p className="text-xs text-[var(--color-danger-700)]">
                            Could not load Matter documents.
                          </p>
                        ) : matterAttachments.length === 0 ? (
                          <p className="text-xs text-[var(--color-mute)]">
                            No documents attached to this Matter yet.
                          </p>
                        ) : (
                          <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto">
                            {matterAttachments.map((att) => {
                              const label =
                                att.original_filename || att.filename || `attachment-${att.id}`;
                              const checked = selectedAttachmentIds.includes(att.id);
                              return (
                                <label
                                  key={att.id}
                                  className="flex cursor-pointer items-center gap-2 rounded border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs text-[var(--color-ink)]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedAttachmentIds((prev) =>
                                        e.target.checked
                                          ? [...prev, att.id]
                                          : prev.filter((id) => id !== att.id),
                                      );
                                    }}
                                  />
                                  <span className="truncate font-medium">{label}</span>
                                </label>
                              );
                            })}
                          </div>
                        )
                      ) : null}
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={
                            !importMatterId ||
                            selectedAttachmentIds.length === 0 ||
                            importMatterAttachmentsMut.isPending
                          }
                          onClick={() => importMatterAttachmentsMut.mutate()}
                        >
                          {importMatterAttachmentsMut.isPending
                            ? "Importing…"
                            : "Import selected"}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {uploadStatusMsg ? (
                    <p className="text-xs text-[var(--color-success-700)]">{uploadStatusMsg}</p>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            <Card boxed>
              <CardHeader>
                <CardTitle>Vault documents ({documents.length})</CardTitle>
              </CardHeader>
              <CardContent className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
                {documents.length === 0 ? (
                  <p className="text-xs text-[var(--color-mute)]">
                    Upload agreements or a .zip bundle to populate this vault.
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
            {activeVault ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-4 py-3"
                data-testid="selected-vault-header"
              >
                <span className="text-sm font-semibold text-[var(--color-ink)]">
                  {activeVault.name} ({activeVault.vault_code})
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  {activeVault.linked_matter_id ? (
                    <div className="flex items-center gap-1.5 text-xs text-[var(--color-ink-2)]">
                      <ShieldCheck className="h-3.5 w-3.5 text-[var(--color-brand-700)]" />
                      <span className="text-[var(--color-mute)]">Linked Matter:</span>
                      <span className="font-medium text-[var(--color-ink)]">
                        <MatterName
                          matterId={activeVault.linked_matter_id}
                          fallback={activeVault.linked_matter_code ?? "Linked Matter"}
                        />
                      </span>
                    </div>
                  ) : null}
                  {activeVault.can_delete ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={deleteVaultMut.isPending}
                      onClick={() => setDeletingVault(activeVault)}
                      data-testid="vault-delete-btn"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--color-danger-text)]" aria-hidden />
                      Delete vault
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showAskDrawer && activeVault ? (
              <Card boxed>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4" />
                    Ask this vault — grounded multi-document Q&amp;A
                  </CardTitle>
                  <CardDescription>
                    Scans 100% of every document in {activeVault.name} and cites [Filename, Page N].
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    <Input
                      aria-label="Ask Vault question"
                      className="min-w-[240px] flex-1"
                      placeholder="e.g., Which agreements require prior written consent upon Change of Control or cap indemnity below 25%?"
                      value={vaultQuestion}
                      onChange={(e) => setVaultQuestion(e.target.value)}
                    />
                    {askVaultMut.isPending ? (
                      <Button
                        type="button"
                        variant="outline"
                        data-testid="vault-stop-query"
                        onClick={() => askAbortRef.current?.abort()}
                      >
                        <X className="h-4 w-4" aria-hidden />
                        Stop query
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      disabled={!vaultQuestion.trim() || !canRunAi || askVaultMut.isPending}
                      onClick={() => askVaultMut.mutate()}
                    >
                      {askVaultMut.isPending ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                          Scanning vault…
                        </>
                      ) : (
                        "Ask vault"
                      )}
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
                            className="inline-flex flex-wrap items-center gap-2 rounded border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-semibold text-[var(--color-brand-700)]">
                              {cit.citation_tag}
                            </span>{" "}
                            <span className="text-[var(--color-mute)]">
                              ({cit.section_heading ?? "Clause"})
                            </span>
                            {selectedVaultId ? (
                              <button
                                type="button"
                                data-testid={`vault-citation-verify-${i}`}
                                onClick={() =>
                                  setVerificationTarget({
                                    kind: "vault_document",
                                    vaultId: selectedVaultId,
                                    documentId: cit.document_id,
                                    filename: cit.filename,
                                    pageNumber: cit.page_number,
                                    quote: cit.verbatim_quote,
                                    columnLabel: cit.section_heading,
                                  })
                                }
                                className="inline-flex items-center gap-1 font-semibold text-[var(--color-brand-700)] hover:underline"
                              >
                                <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                                Verify page
                              </button>
                            ) : null}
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
                      Diligence review matrix
                    </CardTitle>
                    <CardDescription>
                      15 built-in legal templates + custom typed extraction columns · Full-document coverage
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {reviewTables.length > 0 ? (
                      <select
                        aria-label="Select review table"
                        className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm"
                        value={selectedTableId ?? ""}
                        onChange={(e) => {
                          const chosen = reviewTables.find(
                            (rt) => rt.id === e.target.value,
                          );
                          if (!chosen) return;
                          hydratedUrlTableRef.current = chosen.id;
                          hydratedUrlCellRef.current = "";
                          setSelectedTableId(chosen.id);
                          setSelectedCellKey(null);
                          setUrlParams({
                            vault: selectedVaultId ?? "",
                            table: chosen.id,
                            cell: "",
                          });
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
                        aria-pressed={showNewTableBuilder}
                        onClick={() => setShowNewTableBuilder((prev) => !prev)}
                        data-testid="new-review-table-btn"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New review table
                      </Button>
                    ) : null}
                    {runExtractionMut.isPending ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="vault-stop-extraction"
                        onClick={() => extractionAbortRef.current?.abort()}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                        Stop extraction
                      </Button>
                    ) : null}
                    {selectedTableId && canRunAi ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={runExtractionMut.isPending}
                        onClick={() => runExtractionMut.mutate()}
                      >
                        {runExtractionMut.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        Run full-document review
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
                        Export .xlsx matrix
                      </Button>
                    ) : null}
                  </div>
                </div>
                {runExtractionMut.isPending ? (
                  <div
                    role="status"
                    data-testid="vault-extraction-progress"
                    className="mt-2 flex items-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-brand-700)]" aria-hidden />
                    <span>
                      Running full-document extraction across {documents.length || 1} vault document(s)…
                    </span>
                  </div>
                ) : null}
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
                      <option value="">Custom columns only</option>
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
                      <option value="text">Text summary</option>
                      <option value="boolean">Yes / No</option>
                      <option value="currency">Currency / Cap %</option>
                      <option value="date">Date / Duration</option>
                      <option value="risk_rating">Risk rating</option>
                    </select>
                    <Input
                      aria-label="Custom extraction instructions"
                      placeholder="Extraction prompt & risk triggers..."
                      value={customColPrompt}
                      onChange={(e) => setCustomColPrompt(e.target.value)}
                    />
                    <Button type="button" variant="outline" onClick={handleAddCustomColumn}>
                      Add custom column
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
                      Create &amp; run extraction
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
                        High/critical risk: {matrix.summary_stats.high_risk_cells}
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
                                  const active = Boolean(cell && inspectedCell?.id === cell.id);
                                  return (
                                    <td
                                      key={col.key}
                                      onClick={() => {
                                        if (!cell) return;
                                        setSelectedCellKey(cell.id);
                                        setUrlParams({
                                          vault: selectedVaultId ?? "",
                                          table: selectedTableId ?? "",
                                          cell: cell.id,
                                        });
                                      }}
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
                                                className="h-3.5 w-3.5 text-[var(--color-success-700)]"
                                              />
                                            ) : cell.review_status === "flagged" ? (
                                              <AlertTriangle
                                                aria-label="Flagged cell"
                                                className="h-3.5 w-3.5 text-[var(--color-warning-700)]"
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
                                Cell citation &amp; page inspector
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

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-mute)]">
                            <span>
                              <strong>Page {inspectedCell.page_number ?? "—"}</strong> ·{" "}
                              {inspectedCell.section_heading ?? "Operative Clause"}
                            </span>
                            {selectedVaultId ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-testid="vault-verify-source-page"
                                onClick={() => {
                                  const cellDocId =
                                    inspectedCell.vault_document_id ||
                                    (
                                      inspectedCell as VaultExtractionCellRecord & {
                                        document_id?: string;
                                      }
                                    ).document_id ||
                                    "";
                                  const docRecord =
                                    matrix.documents.find((d) => d.id === cellDocId) ??
                                    documents.find((d) => d.id === cellDocId);
                                  const colLabel =
                                    matrix.table.columns.find(
                                      (c) => c.key === inspectedCell.column_key,
                                    )?.label ?? inspectedCell.column_key;
                                  setVerificationTarget({
                                    kind: "vault_document",
                                    vaultId: selectedVaultId,
                                    documentId: cellDocId,
                                    filename: docRecord?.filename ?? null,
                                    pageNumber: inspectedCell.page_number,
                                    quote: inspectedCell.verbatim_quote,
                                    columnLabel: colLabel,
                                  });
                                }}
                              >
                                <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                                Verify source page
                              </Button>
                            ) : null}
                          </div>

                          <div className="rounded border border-[var(--color-line)] bg-white p-2.5 text-xs">
                            <div className="mb-1 font-semibold text-[var(--color-ink)]">
                              Extracted synthesis
                            </div>
                            <p className="text-[var(--color-ink-2)]">
                              {inspectedCell.extracted_value}
                            </p>
                          </div>

                          <div className="rounded border border-[var(--color-line)] bg-white p-2.5 text-xs">
                            <div className="mb-1 font-semibold text-[var(--color-ink)]">
                              Verified verbatim quote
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
                                Approve cell
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={reviewCellMut.isPending}
                                onClick={() => reviewCellMut.mutate("flagged")}
                              >
                                <Flag className="h-3.5 w-3.5" />
                                Flag risk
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
                    title="No review table selected"
                    description="Choose one of the 15 built-in diligence templates or build custom extraction columns to generate your review matrix."
                  />
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {verificationTarget ? (
        <SourceVerificationDrawer
          target={verificationTarget}
          onClose={() => setVerificationTarget(null)}
        />
      ) : null}

      {deletingVault ? (
        <ConfirmDialog
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setDeletingVault(null);
          }}
          title={`Delete vault "${deletingVault.name}"?`}
          description="This archives and removes the vault from your workspace list. Any linked Matter, Matter documents, and audit trail records are preserved."
          confirmLabel="Delete vault"
          pendingLabel="Deleting…"
          onConfirm={async () => {
            await deleteVaultMut.mutateAsync(deletingVault.id);
          }}
          errorFallback="Could not delete diligence Vault."
          testId="vault-delete-confirm-dialog"
        />
      ) : null}
    </div>
  );
}
