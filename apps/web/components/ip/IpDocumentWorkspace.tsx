"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Archive, Download, FileText, Link2, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { IpDocketPicker } from "@/components/ip/IpDocketPicker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Textarea } from "@/components/ui/Textarea";
import {
  addIpDocumentLinks,
  applyIpDocumentBulk,
  downloadApiFile,
  fetchIpDocumentRetirement,
  fetchIpDocuments,
  fetchIpDocumentsForDocket,
  fetchIpDocumentTaxonomy,
  importIpDocumentAliases,
  previewIpDocumentName,
  previewIpDocumentBulk,
  retireIpDocument,
  seedIpDocumentTaxonomy,
  transitionIpDocument,
  uploadIpDocument,
  uploadIpDocumentVersion,
  type IpDocument,
  type IpDocumentAliasImportResult,
  type IpDocumentBulkItem,
  type IpDocumentBulkPreview,
  type IpDocumentNamingPreview,
  type IpDocumentRetirementBlocker,
  type IpDocumentState,
} from "@/lib/api/endpoints";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import { apiErrorMessage, apiValidationIssues, isApiErrorShape } from "@/lib/api/config";
import {
  addressTextError,
  ipIdentifierError,
  meaningfulTextError,
  validCalendarDateError,
} from "@/lib/field-validation";
import { useSession } from "@/lib/use-session";
import { internalAppHref } from "@/lib/safe-href";

const TAXONOMY_STATUS_ID = "ip-document-taxonomy-status";
const UPLOAD_REQUIREMENTS_ID = "ip-document-upload-requirements";
const BULK_REQUIREMENTS_ID = "ip-document-bulk-requirements";
const ALLOWED_DOCUMENT_EXTENSIONS = new Set(["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"]);
const DOCUMENT_ACCEPT = ".pdf,.docx,.doc,.txt,.png,.jpg,.jpeg";
const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
const MAX_EXISTING_NAMES_PREVIEW = 500;
const MAX_ALIAS_LENGTH = 160;
const EDITABLE_DOCUMENT_STATES = new Set<IpDocumentState>(["draft", "review", "rejected"]);
const ERROR_CLASS = "mt-1 break-words text-xs text-[var(--color-danger-text)]";

function documentFileError(file: File | null): string | null {
  if (!file) return null;
  const parts = file.name.split(".");
  const ext = parts.length > 1 ? (parts.pop() ?? "").toLowerCase() : "";
  if (!ext || !ALLOWED_DOCUMENT_EXTENSIONS.has(ext)) {
    return "Unsupported file type. Upload a PDF, DOCX, DOC, TXT, PNG, JPG, or JPEG file.";
  }
  if (file.size <= 0) {
    return "File is empty. Choose a non-empty file.";
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return "File exceeds the 50 MB limit.";
  }
  return null;
}

function optionalTextFieldError(value: string, label: string, maxLength: number): string | null {
  if (value.length === 0) return null;
  if (!value.trim()) return `${label} cannot be blank or spaces only.`;
  return meaningfulTextError(value, label, { required: false, minLength: 2, maxLength });
}

function optionalMarkFieldError(value: string, label: string): string | null {
  if (value.length === 0) return null;
  if (!value.trim()) return `${label} cannot be blank or spaces only.`;
  return addressTextError(value, label, { required: false, maxLength: 160 });
}

function documentDateFieldError(value: string): string | null {
  if (!value.trim()) return null;
  const calendarErr = validCalendarDateError(value, "Document date");
  if (calendarErr) return calendarErr;
  const year = Number(value.slice(0, 4));
  if (year < 1800 || year > 2100) {
    return "Document date year must be between 1800 and 2100.";
  }
  return null;
}

function normalizeAliasKey(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_\-/]+/g, " ");
}

function validateAliasEntries(rawText: string): { aliases: string[]; errors: string[] } {
  if (!rawText) return { aliases: [], errors: [] };
  const rawTokens = rawText.split(/\r?\n|,/);
  const aliases: string[] = [];
  const errors: string[] = [];
  const seen = new Map<string, string>();
  let hasEmptyBetweenCommas = false;

  for (const raw of rawTokens) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (raw.length > 0 && rawText.trim().length === 0) {
        hasEmptyBetweenCommas = true;
      }
      continue;
    }
    aliases.push(trimmed);
    const label = `Alias "${trimmed.slice(0, 40)}"`;
    const textErr = meaningfulTextError(trimmed, label, {
      required: true,
      minLength: 2,
      maxLength: MAX_ALIAS_LENGTH,
    });
    if (textErr) {
      errors.push(textErr);
      continue;
    }
    const normalized = normalizeAliasKey(trimmed);
    const prior = seen.get(normalized);
    if (prior) {
      errors.push(`Duplicate alias "${trimmed}" conflicts with "${prior}" in this list.`);
    } else {
      seen.set(normalized, trimmed);
    }
  }

  if (aliases.length === 0 && (rawText.length > 0 || hasEmptyBetweenCommas)) {
    errors.push("Enter at least one valid alias name.");
  }
  return { aliases, errors };
}

function isDocumentEditable(document: IpDocument): boolean {
  const version = document.versions[0];
  if (!version) return false;
  const retiredAt = (document as { retired_at?: string | null }).retired_at;
  if (document.retirement || retiredAt || document.read_only_reason) return false;
  return EDITABLE_DOCUMENT_STATES.has(version.state);
}

function formatList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const NEXT_STATE: Partial<Record<IpDocumentState, IpDocumentState>> = {
  draft: "review",
  review: "approved",
  approved: "filed",
  filed: "served",
  served: "accepted",
  rejected: "draft",
};

export function IpDocumentWorkspace({
  canUpload,
  canManage,
  canReview,
  canConfigure,
  assetType = "Trademark",
  scopeDocketId,
  scopeDocketTitle,
  preferredDocketId,
}: {
  assetType?: "Trademark" | "Patent";
  /**
   * A record's own document area: documents are listed for, and uploaded to,
   * this docket only. Without it the linked docket is chosen from every
   * docket the user can see (server search and paging, never a first page).
   */
  scopeDocketId?: string;
  scopeDocketTitle?: string;
  /** Preselects this record as the linked docket (deep links); nothing else is preselected. */
  preferredDocketId?: string;
  canUpload: boolean;
  canManage: boolean;
  canReview: boolean;
  canConfigure: boolean;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [clientCode, setClientCode] = useState("");
  const [mark, setMark] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [applicationNo, setApplicationNo] = useState("");
  const [proceedingType, setProceedingType] = useState("");
  const [proceedingNo, setProceedingNo] = useState("");
  const [documentDate, setDocumentDate] = useState(() => todayLocalDateInput());
  const [taxonomyKey, setTaxonomyKey] = useState("");
  const [chosenDocketId, setDocketId] = useState(() => preferredDocketId ?? "");
  const docketId = scopeDocketId ?? chosenDocketId;
  const [confidentiality, setConfidentiality] = useState<
    "internal" | "confidential" | "restricted"
  >(assetType === "Patent" ? "restricted" : "internal");
  const [isPrivileged, setIsPrivileged] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [focusedDocumentId, setFocusedDocumentId] = useState<string | null>(null);
  const [bulkTaxonomy, setBulkTaxonomy] = useState("");
  const [bulkPreview, setBulkPreview] = useState<IpDocumentBulkPreview | null>(null);
  const [bulkItems, setBulkItems] = useState<IpDocumentBulkItem[]>([]);
  const [namePreview, setNamePreview] = useState<
    (IpDocumentNamingPreview & { inputKey: string }) | null
  >(null);
  const [aliasTaxonomy, setAliasTaxonomy] = useState("");
  const [aliasText, setAliasText] = useState("");
  const [aliasPreview, setAliasPreview] = useState<IpDocumentAliasImportResult | null>(null);
  const [duplicate, setDuplicate] = useState<{
    documentId: string;
    displayName: string;
  } | null>(null);

  const session = useSession();
  const membershipId = session.context?.membership.id ?? null;
  // History adds retired documents and documents of closed records.
  const [showHistory, setShowHistory] = useState(false);
  const [retiringId, setRetiringId] = useState<string | null>(null);
  const historyToggleId = useId();
  const documents = useQuery({
    queryKey: [
      ...(scopeDocketId ? ["ip", "documents", scopeDocketId] : ["ip", "documents"]),
      ...(showHistory ? ["history"] : []),
    ],
    queryFn: () => scopeDocketId
      ? fetchIpDocumentsForDocket(scopeDocketId, { includeHistory: showHistory })
      : fetchIpDocuments({ includeHistory: showHistory }),
  });
  // Bulk changes only documents the API may still change: not retired and not
  // listed only because their record is closed (the history view).
  const currentDocuments = useMemo(
    () =>
      documents.data?.items.filter(
        (document) => !document.retirement && !document.read_only_reason,
      ) ?? [],
    [documents.data],
  );
  const editableDocuments = useMemo(
    () => currentDocuments.filter(isDocumentEditable),
    [currentDocuments],
  );
  const editableIdSet = useMemo(
    () => new Set(editableDocuments.map((document) => document.id)),
    [editableDocuments],
  );
  const selectedDocument = useMemo(
    () => editableDocuments.find((document) => document.id === focusedDocumentId) ?? null,
    [editableDocuments, focusedDocumentId],
  );
  const focusedLockedDocument = useMemo(
    () =>
      focusedDocumentId && !selectedDocument
        ? currentDocuments.find((document) => document.id === focusedDocumentId) ?? null
        : null,
    [currentDocuments, focusedDocumentId, selectedDocument],
  );
  // Keep selectedIds pruned to still-editable documents so stale IDs never send items: [].
  useEffect(() => {
    setSelectedIds((current) => {
      const next = current.filter((id) => editableIdSet.has(id));
      return next.length === current.length ? current : next;
    });
    setFocusedDocumentId((current) =>
      current && currentDocuments.some((doc) => doc.id === current) ? current : null,
    );
  }, [currentDocuments, editableIdSet]);

  const effectiveSelectedIds = useMemo(() => {
    const checked = selectedIds.filter((id) => editableIdSet.has(id));
    if (checked.length > 0) return checked;
    return selectedDocument ? [selectedDocument.id] : [];
  }, [editableIdSet, selectedDocument, selectedIds]);

  const taxonomy = useQuery({
    queryKey: ["ip", "document-taxonomy"],
    queryFn: fetchIpDocumentTaxonomy,
  });
  const activeTaxonomy = useMemo(
    () => taxonomy.data?.entries.filter((entry) => entry.is_active) ?? [],
    [taxonomy.data],
  );
  // Every classification sent to the API is one the server listed as active.
  // A stale or never-chosen key resolves to "", which keeps its actions disabled.
  const activeTaxonomyKeys = useMemo(
    () => new Set(activeTaxonomy.map((entry) => entry.key)),
    [activeTaxonomy],
  );
  const documentTaxonomyKey = activeTaxonomyKeys.has(taxonomyKey) ? taxonomyKey : "";
  const aliasTaxonomyKey = activeTaxonomyKeys.has(aliasTaxonomy) ? aliasTaxonomy : "";
  const bulkTaxonomyKey = activeTaxonomyKeys.has(bulkTaxonomy) ? bulkTaxonomy : "";
  const taxonomyReady = activeTaxonomy.length > 0;
  const taxonomyDescription = taxonomyReady ? undefined : TAXONOMY_STATUS_ID;
  const showsBulk = currentDocuments.length > 0 && canManage;
  const showsTaxonomyStatus = !taxonomyReady && (canUpload || canConfigure || showsBulk);
  const existingDisplayNames = useMemo(
    () =>
      (documents.data?.items ?? [])
        .flatMap((document) => document.versions.map((version) => version.display_name))
        .sort((left, right) => left.localeCompare(right)),
    [documents.data],
  );
  const boundedExistingNames = useMemo(
    () => existingDisplayNames.slice(0, MAX_EXISTING_NAMES_PREVIEW),
    [existingDisplayNames],
  );

  // Clear stale bulk preview whenever target classification or selection changes (BUG-011).
  const bulkSelectionKey = `${bulkTaxonomyKey}::${effectiveSelectedIds.join(",")}`;
  useEffect(() => {
    setBulkPreview(null);
    setBulkItems([]);
  }, [bulkSelectionKey]);

  const markFieldLabel = assetType === "Patent" ? "Invention" : "Mark";
  const titleFieldError = optionalTextFieldError(title, "Title", 255);
  const clientCodeError = ipIdentifierError(clientCode, "Client code", { required: false, maxLength: 80 });
  const markError = optionalMarkFieldError(mark, markFieldLabel);
  const jurisdictionError = optionalTextFieldError(jurisdiction, "Jurisdiction", 80);
  const applicationNoError = ipIdentifierError(applicationNo, "Application number", { required: false, maxLength: 120 });
  const proceedingTypeError = optionalTextFieldError(proceedingType, "Proceeding type", 80);
  const proceedingNoError = ipIdentifierError(proceedingNo, "Proceeding number", { required: false, maxLength: 120 });
  const documentDateError = documentDateFieldError(documentDate);
  const hasUploadValidationErrors = Boolean(
    fileError
    || titleFieldError
    || clientCodeError
    || markError
    || jurisdictionError
    || applicationNoError
    || proceedingTypeError
    || proceedingNoError
    || documentDateError,
  );

  const currentPreviewKey = JSON.stringify([
    assetType,
    file?.name ?? "",
    file?.size ?? 0,
    file?.lastModified ?? 0,
    clientCode.trim(),
    mark.trim(),
    jurisdiction.trim(),
    applicationNo.trim(),
    proceedingType.trim(),
    proceedingNo.trim(),
    documentTaxonomyKey,
    documentDate,
    ...boundedExistingNames,
  ]);
  const hasCurrentPreview = namePreview?.inputKey === currentPreviewKey;
  // The conflict check compares against every existing name, so a preview
  // waits for the list; one sent earlier would be checked against no names.
  const existingNamesLoaded = documents.isSuccess;
  const uploadRequirements = [
    !file ? "the original file" : null,
    !documentTaxonomyKey ? "a classification" : null,
    !docketId ? "a linked docket" : null,
  ].filter((value): value is string => value !== null);
  const uploadHint = !taxonomyReady
    ? null
    : hasUploadValidationErrors
      ? "Fix the highlighted upload fields before previewing or uploading."
      : uploadRequirements.length
        ? `Choose ${formatList(uploadRequirements)} before upload.`
        : documents.isError
          ? "Existing document names did not load. Retry the document list before the name preview."
          : !existingNamesLoaded
            ? "Loading existing document names before the name preview."
            : !hasCurrentPreview
              ? "Preview the controlled name before upload."
              : null;
  const uploadDescription =
    taxonomyDescription ?? (uploadHint ? UPLOAD_REQUIREMENTS_ID : undefined);
  const { aliases, errors: aliasValidationErrors } = useMemo(
    () => validateAliasEntries(aliasText),
    [aliasText],
  );
  const bulkHint = !taxonomyReady
    ? null
    : editableDocuments.length === 0
      ? "No editable documents are available for bulk reclassification (approved, filed, served, and accepted documents are locked)."
      : effectiveSelectedIds.length === 0 && !bulkTaxonomyKey
        ? "Select at least one editable document below (or click an editable document card) and choose a classification."
        : effectiveSelectedIds.length === 0
          ? focusedLockedDocument
            ? "The opened document is locked. Check one or more editable draft/review documents below to reclassify."
            : "Select at least one editable document below (or click Select all editable) to preview bulk changes."
          : !bulkTaxonomyKey
            ? "Choose a new classification to preview rename and classification."
            : null;
  const bulkDescription = taxonomyDescription ?? (bulkHint ? BULK_REQUIREMENTS_ID : undefined);

  useEffect(() => {
    // A new deep link chooses its record; the user's own choice is otherwise kept.
    if (preferredDocketId) setDocketId(preferredDocketId);
  }, [preferredDocketId]);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["ip", "documents"] });
  };

  const upload = useMutation({
    mutationFn: () => {
      if (!file || !docketId) throw new Error("Choose a file and linked docket.");
      if (hasUploadValidationErrors) throw new Error("Fix the highlighted upload fields before uploading.");
      if (!documentTaxonomyKey) throw new Error("Choose a classification.");
      if (!hasCurrentPreview) throw new Error("Preview the controlled name before upload.");
      return uploadIpDocument({
        assetType,
        file,
        taxonomyKey: documentTaxonomyKey,
        title: title.trim(),
        confidentiality,
        isPrivileged,
        clientCode: clientCode.trim(),
        mark: mark.trim(),
        jurisdiction: jurisdiction.trim(),
        applicationNo: applicationNo.trim(),
        proceedingType: proceedingType.trim(),
        proceedingNo: proceedingNo.trim(),
        documentDate,
        docketId,
      });
    },
    onSuccess: async (result) => {
      if (result.outcome === "duplicate_found") {
        const candidate = result.duplicate_candidates[0];
        setDuplicate(
          candidate
            ? { documentId: candidate.document_id, displayName: candidate.display_name }
            : null,
        );
        return;
      }
      setFile(null);
      setFileError(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setTitle("");
      setNamePreview(null);
      toast.success("Document uploaded; immutable original and processing evidence retained.");
      await refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Document upload failed.")),
  });
  const previewName = useMutation({
    mutationFn: async (inputKey: string) => {
      if (!file) throw new Error("Choose a file before previewing its controlled name.");
      if (hasUploadValidationErrors) throw new Error("Fix the highlighted fields before previewing.");
      if (!documentTaxonomyKey) throw new Error("Choose a classification.");
      const extension = file.name.includes(".") ? (file.name.split(".").pop() ?? "") : "";
      const result = await previewIpDocumentName({
        assetType,
        clientCode: clientCode.trim(),
        mark: mark.trim(),
        jurisdiction: jurisdiction.trim(),
        applicationNo: applicationNo.trim(),
        proceedingType: proceedingType.trim(),
        proceedingNo: proceedingNo.trim(),
        taxonomyKey: documentTaxonomyKey,
        documentDate,
        version: 1,
        extension,
        existingNames: boundedExistingNames,
      });
      return { ...result, inputKey };
    },
    onSuccess: setNamePreview,
    onError: (error) => toast.error(apiErrorMessage(error, "Name preview failed.")),
  });
  const reuse = useMutation({
    mutationFn: async () => {
      if (!duplicate || !docketId) throw new Error("Choose a docket for the reused document.");
      const current = documents.data?.items.find((row) => row.id === duplicate.documentId);
      if (!current) throw new Error("Refresh the document list before reusing this version.");
      return addIpDocumentLinks({
        documentId: current.id,
        expectedCurrentVersion: current.current_version,
        docketId,
      });
    },
    onSuccess: async () => {
      setDuplicate(null);
      toast.success("Existing content linked without creating a duplicate binary.");
      await refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not reuse document.")),
  });
  const transition = useMutation({
    mutationFn: (input: {
      documentId: string;
      version: number;
      expectedState: IpDocumentState;
      targetState: IpDocumentState;
    }) => transitionIpDocument(input),
    onSuccess: refresh,
    onError: (error) => toast.error(apiErrorMessage(error, "Document state did not change.")),
  });
  const newVersion = useMutation({
    mutationFn: (input: { document: IpDocument; file: File }) =>
      uploadIpDocumentVersion({
        assetType,
        documentId: input.document.id,
        expectedCurrentVersion: input.document.current_version,
        file: input.file,
        clientCode,
        mark,
        jurisdiction,
        applicationNo,
        proceedingType,
        proceedingNo,
        documentDate,
      }),
    onSuccess: async (result) => {
      if (result.outcome === "duplicate_found") {
        toast.error("Those bytes already exist. Reuse the existing document link instead.");
      } else {
        toast.success("New immutable version uploaded; the prior version is superseded.");
        await refresh();
      }
    },
    onError: (error) => toast.error(apiErrorMessage(error, "New version upload failed.")),
  });
  const download = useMutation({
    mutationFn: (input: { documentId: string; version: number; filename: string }) =>
      downloadApiFile(
        `/api/ip/documents/${encodeURIComponent(input.documentId)}/versions/${input.version}/download`,
        input.filename,
      ),
    onError: (error) => toast.error(apiErrorMessage(error, "Document download failed.")),
  });
  const importAliases = useMutation({
    mutationFn: async (dryRun: boolean) => {
      if (!aliasTaxonomyKey) throw new Error("Choose the classification these aliases map to.");
      return importIpDocumentAliases({ taxonomyKey: aliasTaxonomyKey, aliases, dryRun });
    },
    onSuccess: async (result) => {
      setAliasPreview(result);
      if (!result.dry_run) {
        toast.success(`${result.imported_count} taxonomy aliases imported.`);
        setAliasText("");
        await queryClient.invalidateQueries({ queryKey: ["ip", "document-taxonomy"] });
      }
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Alias import failed.")),
  });
  const seedTaxonomy = useMutation({
    mutationFn: seedIpDocumentTaxonomy,
    onSuccess: async (result) => {
      queryClient.setQueryData(["ip", "document-taxonomy"], result);
      toast.success("Standard document classifications loaded.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ip", "document-taxonomy"] }),
        queryClient.invalidateQueries({ queryKey: ["ip", "readiness"] }),
      ]);
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Standard classifications could not be loaded.")),
  });
  const previewBulk = useMutation({
    mutationFn: async () => {
      if (!bulkTaxonomyKey) throw new Error("Choose the new classification.");
      const chosen = editableDocuments.filter((row) => effectiveSelectedIds.includes(row.id));
      if (chosen.length === 0) throw new Error("Select at least one editable document.");
      const items: IpDocumentBulkItem[] = chosen.map((row) => ({
        document_id: row.id,
        expected_current_version: row.current_version,
        expected_taxonomy_key: row.taxonomy_key,
        taxonomy_key: bulkTaxonomyKey,
        naming: {
          client_code: clientCode.trim() || null,
          asset_type: assetType,
          document_type: bulkTaxonomyKey,
          document_date: todayLocalDateInput(),
          version: row.current_version,
          extension: row.versions[0]?.original_filename.split(".").pop() ?? null,
        },
      }));
      setBulkItems(items);
      return previewIpDocumentBulk(items);
    },
    onSuccess: setBulkPreview,
    onError: (error) => toast.error(apiErrorMessage(error, "Bulk preview failed.")),
  });
  const applyBulk = useMutation({
    mutationFn: () => {
      if (!bulkPreview) throw new Error("Preview the bulk change first.");
      return applyIpDocumentBulk({ items: bulkItems, previewToken: bulkPreview.preview_token });
    },
    onSuccess: async () => {
      setBulkPreview(null);
      setBulkItems([]);
      setSelectedIds([]);
      setFocusedDocumentId(null);
      toast.success("Previewed classification and rename changes applied atomically.");
      await refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Bulk apply failed.")),
  });

  return (
    <Card className="min-w-0" data-testid="ip-document-workspace">
      <CardHeader>
        <CardTitle as="h2">Document workflow</CardTitle>
        <p className="text-sm text-[var(--color-mute)]">
          Controlled names, immutable originals, version locks, OCR quality, and reusable links.
        </p>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        {showsTaxonomyStatus ? (
          <TaxonomyStatus
            state={
              taxonomy.isPending
                ? "loading"
                : taxonomy.isError && !taxonomy.data
                  ? "error"
                  : (taxonomy.data?.entries.length ?? 0) === 0
                    ? "empty"
                    : "inactive"
            }
            error={taxonomy.error}
            onRetry={() => taxonomy.refetch()}
            canConfigure={canConfigure}
            seeding={seedTaxonomy.isPending}
            seedError={seedTaxonomy.isError ? seedTaxonomy.error : null}
            onSeed={() => seedTaxonomy.mutate()}
          />
        ) : null}
        {canUpload ? (
          <form
            noValidate
            className="grid min-w-0 gap-3 rounded-lg border border-[var(--color-line)] p-4 md:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!hasUploadValidationErrors) upload.mutate();
            }}
          >
            <div className="min-w-0 md:col-span-2">
              <Label htmlFor="ip-document-file">Original file</Label>
              <Input
                ref={fileInputRef}
                id="ip-document-file"
                type="file"
                accept={DOCUMENT_ACCEPT}
                aria-invalid={fileError ? true : undefined}
                aria-describedby={fileError ? "ip-document-file-error" : "ip-document-file-help"}
                onChange={(event) => {
                  const chosenFile = event.target.files?.[0] ?? null;
                  const err = documentFileError(chosenFile);
                  if (err) {
                    setFile(null);
                    setFileError(err);
                    setNamePreview(null);
                  } else {
                    setFile(chosenFile);
                    setFileError(null);
                  }
                }}
              />
              <p id="ip-document-file-help" className="mt-1 text-xs text-[var(--color-mute)]">
                Accepted formats: PDF, DOCX, DOC, TXT, PNG, JPG, JPEG (up to 50 MB). Original name and bytes remain immutable; the controlled display name is separate.
              </p>
              {fileError ? (
                <p id="ip-document-file-error" role="alert" className={ERROR_CLASS}>
                  {fileError}
                </p>
              ) : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-title">Title</Label>
              <Input
                id="ip-document-title"
                maxLength={255}
                value={title}
                aria-invalid={titleFieldError ? true : undefined}
                aria-describedby={titleFieldError ? "ip-document-title-error" : undefined}
                onChange={(e) => setTitle(e.target.value)}
              />
              {titleFieldError ? <p id="ip-document-title-error" className={ERROR_CLASS}>{titleFieldError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-client">Client code</Label>
              <Input
                id="ip-document-client"
                maxLength={80}
                value={clientCode}
                aria-invalid={clientCodeError ? true : undefined}
                aria-describedby={clientCodeError ? "ip-document-client-error" : undefined}
                onChange={(e) => setClientCode(e.target.value)}
              />
              {clientCodeError ? <p id="ip-document-client-error" className={ERROR_CLASS}>{clientCodeError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-mark">{markFieldLabel}</Label>
              <Input
                id="ip-document-mark"
                maxLength={160}
                value={mark}
                aria-invalid={markError ? true : undefined}
                aria-describedby={markError ? "ip-document-mark-error" : undefined}
                onChange={(e) => setMark(e.target.value)}
              />
              {markError ? <p id="ip-document-mark-error" className={ERROR_CLASS}>{markError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-jurisdiction">Jurisdiction</Label>
              <Input
                id="ip-document-jurisdiction"
                maxLength={80}
                value={jurisdiction}
                aria-invalid={jurisdictionError ? true : undefined}
                aria-describedby={jurisdictionError ? "ip-document-jurisdiction-error" : undefined}
                onChange={(e) => setJurisdiction(e.target.value)}
              />
              {jurisdictionError ? <p id="ip-document-jurisdiction-error" className={ERROR_CLASS}>{jurisdictionError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-application">Application number</Label>
              <Input
                id="ip-document-application"
                maxLength={120}
                value={applicationNo}
                aria-invalid={applicationNoError ? true : undefined}
                aria-describedby={applicationNoError ? "ip-document-application-error" : undefined}
                onChange={(e) => setApplicationNo(e.target.value)}
              />
              {applicationNoError ? <p id="ip-document-application-error" className={ERROR_CLASS}>{applicationNoError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-proceeding-type">Proceeding type</Label>
              <Input
                id="ip-document-proceeding-type"
                maxLength={80}
                value={proceedingType}
                aria-invalid={proceedingTypeError ? true : undefined}
                aria-describedby={proceedingTypeError ? "ip-document-proceeding-type-error" : undefined}
                onChange={(e) => setProceedingType(e.target.value)}
              />
              {proceedingTypeError ? <p id="ip-document-proceeding-type-error" className={ERROR_CLASS}>{proceedingTypeError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-proceeding-number">Proceeding number</Label>
              <Input
                id="ip-document-proceeding-number"
                maxLength={120}
                value={proceedingNo}
                aria-invalid={proceedingNoError ? true : undefined}
                aria-describedby={proceedingNoError ? "ip-document-proceeding-number-error" : undefined}
                onChange={(e) => setProceedingNo(e.target.value)}
              />
              {proceedingNoError ? <p id="ip-document-proceeding-number-error" className={ERROR_CLASS}>{proceedingNoError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-date">Document date</Label>
              <Input
                id="ip-document-date"
                type="date"
                min="1800-01-01"
                max="2100-12-31"
                value={documentDate}
                aria-invalid={documentDateError ? true : undefined}
                aria-describedby={documentDateError ? "ip-document-date-error" : undefined}
                onChange={(e) => setDocumentDate(e.target.value)}
              />
              {documentDateError ? <p id="ip-document-date-error" className={ERROR_CLASS}>{documentDateError}</p> : null}
            </div>
            <div className="min-w-0">
              <Label htmlFor="ip-document-taxonomy">Classification</Label>
              <select
                id="ip-document-taxonomy"
                className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                value={documentTaxonomyKey}
                disabled={!taxonomyReady}
                aria-describedby={taxonomyDescription}
                onChange={(event) => setTaxonomyKey(event.target.value)}
              >
                <TaxonomyPlaceholder loading={taxonomy.isPending} ready={taxonomyReady} />
                {activeTaxonomy.map((entry) => (
                  <option key={entry.key} value={entry.key}>{entry.label}</option>
                ))}
              </select>
            </div>
            {scopeDocketId ? (
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--color-ink)]">Linked docket</p>
                <p className="mt-1 break-words text-sm" data-testid="ip-document-scope-docket">
                  {scopeDocketTitle ?? "This record"}
                </p>
              </div>
            ) : (
              <IpDocketPicker
                id="ip-document-docket"
                className="min-w-0 md:col-span-2"
                label="Linked docket"
                searchLabel="Find the linked docket"
                value={chosenDocketId}
                onChange={(next) => setDocketId(next)}
                required
              />
            )}
            <div className="min-w-0">
              <Label htmlFor="ip-document-confidentiality">Confidentiality</Label>
              <select
                id="ip-document-confidentiality"
                className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={confidentiality}
                onChange={(event) =>
                  setConfidentiality(event.target.value as typeof confidentiality)
                }
              >
                <option value="internal">Internal</option>
                <option value="confidential">Confidential</option>
                <option value="restricted">Restricted</option>
              </select>
            </div>
            <label className="flex min-w-0 items-center gap-2 self-end py-2 text-sm">
              <input
                type="checkbox"
                checked={isPrivileged}
                onChange={(event) => setIsPrivileged(event.target.checked)}
              />
              Attorney-client privileged
            </label>
            {hasCurrentPreview ? (
              <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3 text-sm md:col-span-2">
                <p className="font-semibold">Controlled name preview</p>
                <p className="mt-1 break-all">{namePreview.resolved_name}</p>
                <p className="mt-1 text-xs text-[var(--color-mute)]">
                  Filing state starts as draft. Review the classification, date, linked docket,
                  confidentiality, and controlled name before upload.
                </p>
                {namePreview.conflict_detected ? (
                  <p className="mt-1 text-xs text-[var(--color-warning-800)]">
                    A deterministic conflict suffix will prevent overwrite.
                  </p>
                ) : null}
                {namePreview.warnings.length > 0 ? (
                  <ul
                    className="mt-2 list-disc space-y-1 pl-5 text-xs text-[var(--color-warning-900)]"
                    data-testid="ip-document-name-warnings"
                  >
                    {namePreview.warnings.map((warning, idx) => (
                      <li key={`${warning}-${idx}`} className="break-words">{warning}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <div className="flex min-w-0 w-full flex-wrap gap-2 md:col-span-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => previewName.mutate(currentPreviewKey)}
                disabled={
                  !file
                  || !documentTaxonomyKey
                  || !existingNamesLoaded
                  || hasUploadValidationErrors
                  || previewName.isPending
                }
                aria-describedby={uploadDescription}
              >
                Preview controlled name
              </Button>
              <Button
                type="submit"
                disabled={
                  !file
                  || !documentTaxonomyKey
                  || !docketId
                  || !hasCurrentPreview
                  || hasUploadValidationErrors
                  || upload.isPending
                }
                aria-describedby={uploadDescription}
              >
                <Upload className="h-4 w-4" aria-hidden /> Upload reviewed document
              </Button>
            </div>
            {uploadHint ? (
              <p id={UPLOAD_REQUIREMENTS_ID} className="text-xs text-[var(--color-mute)] md:col-span-2">
                {uploadHint}
              </p>
            ) : null}
          </form>
        ) : null}

        {duplicate ? (
          <div className="flex min-w-0 w-full flex-col gap-3 rounded-lg border border-[var(--color-line)] p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold">Duplicate content found</p>
              <p className="break-words text-sm">Reuse {duplicate.displayName} on the selected docket.</p>
            </div>
            <div className="flex min-w-0 w-full flex-wrap gap-2 sm:w-auto">
              {canManage ? (
                <Button onClick={() => reuse.mutate()} disabled={reuse.isPending}>
                  <Link2 className="h-4 w-4" aria-hidden /> Link existing document
                </Button>
              ) : (
                <p className="text-xs text-[var(--color-warning-900)]">
                  A document manager must approve the reusable legal-record link.
                </p>
              )}
              <Button variant="secondary" onClick={() => setDuplicate(null)}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {canConfigure ? (
          <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--color-line)] p-4">
            <div>
              <p className="font-semibold">Law-firm taxonomy aliases</p>
              <p className="text-sm text-[var(--color-mute)]">
                Paste supplied document names, one per line or comma-separated. Preview detects
                tenant collisions before import.
              </p>
            </div>
            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              <div className="min-w-0">
                <Label htmlFor="ip-alias-taxonomy">Alias classification</Label>
                <select
                  id="ip-alias-taxonomy"
                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  value={aliasTaxonomyKey}
                  disabled={!taxonomyReady}
                  aria-describedby={taxonomyDescription}
                  onChange={(event) => {
                    setAliasTaxonomy(event.target.value);
                    setAliasPreview(null);
                  }}
                >
                  <TaxonomyPlaceholder loading={taxonomy.isPending} ready={taxonomyReady} />
                  {activeTaxonomy.map((entry) => (
                    <option key={entry.key} value={entry.key}>{entry.label}</option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <Label htmlFor="ip-alias-list">Supplied document names</Label>
                <textarea
                  id="ip-alias-list"
                  className="min-h-24 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm"
                  value={aliasText}
                  aria-invalid={aliasValidationErrors.length > 0 ? true : undefined}
                  aria-describedby={aliasValidationErrors.length > 0 ? "ip-alias-list-error" : undefined}
                  onChange={(event) => {
                    setAliasText(event.target.value);
                    setAliasPreview(null);
                  }}
                />
                {aliasValidationErrors.length > 0 ? (
                  <ul id="ip-alias-list-error" role="alert" className={`list-disc pl-5 ${ERROR_CLASS}`}>
                    {aliasValidationErrors.map((err, idx) => (
                      <li key={`${err}-${idx}`}>{err}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
            {aliasPreview ? (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-sm" role="status">
                  {aliasPreview.imported_count} new, {aliasPreview.unchanged_count} unchanged,{" "}
                  {aliasPreview.conflicts.length} conflicts.
                </p>
                {aliasPreview.conflicts.length > 0 ? (
                  <div
                    role="alert"
                    data-testid="ip-alias-conflicts"
                    className="rounded-md border border-[var(--color-line)] p-3 text-xs text-[var(--color-danger-700)]"
                  >
                    <p className="font-semibold">
                      Conflicting aliases cannot be imported until resolved:
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {aliasPreview.conflicts.map((conflict) => {
                        const existingLabel =
                          activeTaxonomy.find((entry) => entry.key === conflict.existing_taxonomy_key)
                            ?.label ?? conflict.existing_taxonomy_key;
                        return (
                          <li
                            key={`${conflict.normalized_alias}-${conflict.existing_taxonomy_key}`}
                            className="break-words"
                          >
                            <span className="font-medium">{conflict.alias}</span> already maps to{" "}
                            <span className="font-medium">{existingLabel}</span>.
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="flex min-w-0 w-full flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => importAliases.mutate(true)}
                disabled={
                  aliases.length === 0
                  || aliasValidationErrors.length > 0
                  || !aliasTaxonomyKey
                  || importAliases.isPending
                }
                aria-describedby={taxonomyDescription}
              >
                Preview alias import
              </Button>
              <Button
                onClick={() => importAliases.mutate(false)}
                disabled={
                  !aliasPreview
                  || !aliasPreview.dry_run
                  || aliasPreview.conflicts.length > 0
                  || aliasPreview.imported_count === 0
                  || aliasValidationErrors.length > 0
                  || !aliasTaxonomyKey
                  || importAliases.isPending
                }
              >
                Import reviewed aliases
              </Button>
            </div>
          </div>
        ) : null}

        {showsBulk ? (
          <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--color-line)] p-4" data-testid="ip-bulk-classification">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-mute)]">
              <span data-testid="ip-bulk-selection-summary">
                {selectedIds.length > 0
                  ? `${selectedIds.length} document${selectedIds.length === 1 ? "" : "s"} selected`
                  : selectedDocument
                    ? "1 opened document selected (or check rows below for multiple)"
                    : "0 documents selected"}
              </span>
              <div className="flex flex-wrap gap-2">
                {editableDocuments.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedIds(editableDocuments.map((row) => row.id))}
                    disabled={selectedIds.length === editableDocuments.length}
                  >
                    Select all editable ({editableDocuments.length})
                  </Button>
                ) : null}
                {effectiveSelectedIds.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setSelectedIds([]);
                      setFocusedDocumentId(null);
                    }}
                  >
                    Clear selection
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
              <div className="min-w-0 flex-1">
                <Label htmlFor="ip-bulk-taxonomy">Bulk classification</Label>
                <select
                  id="ip-bulk-taxonomy"
                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  value={bulkTaxonomyKey}
                  disabled={!taxonomyReady}
                  aria-describedby={taxonomyDescription}
                  onChange={(event) => setBulkTaxonomy(event.target.value)}
                >
                  <TaxonomyPlaceholder loading={taxonomy.isPending} ready={taxonomyReady} />
                  {activeTaxonomy.map((entry) => (
                    <option key={entry.key} value={entry.key}>{entry.label}</option>
                  ))}
                </select>
              </div>
              <Button
                variant="secondary"
                onClick={() => previewBulk.mutate()}
                disabled={effectiveSelectedIds.length === 0 || !bulkTaxonomyKey || previewBulk.isPending}
                aria-describedby={bulkDescription}
              >
                Preview rename and classification
              </Button>
            </div>
            {bulkHint ? (
              <p id={BULK_REQUIREMENTS_ID} className="text-xs text-[var(--color-mute)]">
                {bulkHint}
              </p>
            ) : null}
            {bulkPreview ? (
              <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3">
                <p className="font-semibold">Review {bulkPreview.items.length} proposed changes</p>
                {bulkPreview.items.map((item) => (
                  <p key={item.document_id} className="mt-1 break-all text-xs">
                    {item.current_display_name} → {item.proposed_display_name}
                    {item.conflict_detected ? " (conflict suffix added)" : ""}
                  </p>
                ))}
                <Button className="mt-3" onClick={() => applyBulk.mutate()} disabled={applyBulk.isPending}>
                  Apply reviewed changes
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <label
          htmlFor={historyToggleId}
          className="flex min-w-0 items-center gap-2 self-start text-sm"
        >
          <input
            id={historyToggleId}
            type="checkbox"
            checked={showHistory}
            onChange={(event) => {
              setShowHistory(event.target.checked);
              setRetiringId(null);
            }}
          />
          Show retired documents and documents of closed records
        </label>
        {documents.isPending ? (
          <p className="text-sm" role="status">Loading documents…</p>
        ) : documents.isError ? (
          <QueryErrorState
            error={documents.error}
            title="Documents could not be loaded"
            onRetry={() => documents.refetch()}
          />
        ) : documents.data?.items.length === 0 ? (
          <p className="text-sm text-[var(--color-mute)]">
            {showHistory
              ? "No controlled IP documents, current or retired."
              : "No current controlled IP documents. Retired documents appear when you show them above."}
          </p>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            {documents.data?.items.map((document) => {
              const version = document.versions[0];
              if (!version) return null;
              const retired = document.retirement ?? null;
              const closedRecord = !retired && document.read_only_reason === "closed_record";
              const readOnly = !!retired || closedRecord;
              const editable = isDocumentEditable(document);
              const lockedForBulk = !readOnly && !editable;
              const isFocused = focusedDocumentId === document.id;
              const nextState = readOnly ? undefined : NEXT_STATE[version.state];
              const approvalRequired = nextState === "approved" || nextState === "filed";
              const mayOfferRetire = !retired
                && (canManage || (canUpload && !!membershipId && document.created_by_membership_id === membershipId));
              return (
                <article
                  key={document.id}
                  onClick={(event) => {
                    if (readOnly) return;
                    const target = event.target as HTMLElement | null;
                    if (target?.closest("button, input, select, textarea, a, label")) return;
                    setFocusedDocumentId(document.id);
                  }}
                  className={`min-w-0 rounded-lg border p-4 transition-colors ${
                    isFocused
                      ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)]/40"
                      : "border-[var(--color-line)]"
                  }`}
                  data-testid={`ip-document-${document.id}`}
                  data-retired={retired ? "true" : "false"}
                  data-read-only={readOnly ? "true" : "false"}
                  data-focused={isFocused ? "true" : "false"}
                >
                  <div className="flex min-w-0 w-full flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                    <div className="flex min-w-0 gap-3">
                      {canManage && !readOnly ? (
                        <input
                          aria-label={
                            lockedForBulk
                              ? `Locked: ${version.display_name}`
                              : `Select ${version.display_name}`
                          }
                          title={
                            lockedForBulk
                              ? "Locked: approved, filed, served, and accepted documents cannot be bulk-reclassified."
                              : undefined
                          }
                          type="checkbox"
                          disabled={lockedForBulk}
                          checked={!lockedForBulk && selectedIds.includes(document.id)}
                          onChange={(event) => {
                            if (lockedForBulk) return;
                            setSelectedIds((current) =>
                              event.target.checked
                                ? current.includes(document.id)
                                  ? current
                                  : [...current, document.id]
                                : current.filter((id) => id !== document.id),
                            );
                          }}
                        />
                      ) : null}
                      <FileText className="mt-1 h-5 w-5 shrink-0" aria-hidden />
                      <div className="min-w-0">
                        <p className="break-all font-semibold">{version.display_name}</p>
                        <p className="break-all text-xs text-[var(--color-mute)]">
                          Original: {version.original_filename} · SHA-256 {version.sha256_hex.slice(0, 12)}…
                        </p>
                        <div className="mt-2 flex min-w-0 flex-wrap gap-2">
                          <Badge>{document.taxonomy_label}</Badge>
                          <Badge tone={version.state === "accepted" ? "success" : "brand"}>
                            {version.state} · v{version.version}
                          </Badge>
                          {lockedForBulk ? <Badge tone="neutral">Locked</Badge> : null}
                          {document.is_privileged ? <Badge tone="warning">Privileged</Badge> : null}
                          {document.confidentiality !== "internal" ? (
                            <Badge tone="warning">{enumLabel(document.confidentiality)}</Badge>
                          ) : null}
                          {retired ? <Badge tone="neutral">Retired</Badge> : null}
                          {closedRecord ? <Badge tone="neutral">Closed record</Badge> : null}
                        </div>
                        {retired ? (
                          <p className="mt-2 break-words text-xs text-[var(--color-mute)]">
                            Retired {formatLegalDate(retired.retired_at)}{" "}
                            by {retired.retired_by_name}: {retired.reason}. Kept for history; it is
                            no longer offered as evidence.
                          </p>
                        ) : closedRecord ? (
                          <p className="mt-2 break-words text-xs text-[var(--color-mute)]">
                            Its record is closed, so this document is kept for history and cannot
                            change. You can download it or retire it; reopen the record to change it.
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex min-w-0 w-full flex-wrap gap-2 sm:w-auto">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          download.mutate({
                            documentId: document.id,
                            version: version.version,
                            filename: version.original_filename,
                          })
                        }
                        disabled={download.isPending}
                      >
                        <Download className="h-4 w-4" aria-hidden /> Download original
                      </Button>
                      {nextState && canManage && (!approvalRequired || canReview) ? (
                        <Button
                          size="sm"
                          onClick={() =>
                            transition.mutate({
                              documentId: document.id,
                              version: version.version,
                              expectedState: version.state,
                              targetState: nextState,
                            })
                          }
                        >Move to {nextState}</Button>
                      ) : null}
                      {mayOfferRetire ? (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-expanded={retiringId === document.id}
                          aria-controls={`ip-document-retire-${document.id}`}
                          onClick={() => setRetiringId((current) => (current === document.id ? null : document.id))}
                        >
                          <Archive className="h-4 w-4" aria-hidden /> Retire
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {retiringId === document.id && !retired ? (
                    <RetireDocumentPanel
                      document={document}
                      onCancel={() => setRetiringId(null)}
                      onRetired={async () => {
                        setRetiringId(null);
                        await Promise.all([
                          refresh(),
                          queryClient.invalidateQueries({ queryKey: ["ip-documents"] }),
                        ]);
                      }}
                    />
                  ) : null}
                  {version.low_ocr_quality || version.processing_status !== "indexed" ? (
                    <div className="mt-3 flex min-w-0 gap-2 rounded-md p-3 text-sm text-[var(--color-warning-700)]">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                      <span>
                        Low or incomplete extraction quality. AI/search legal conclusions are disabled;
                        review the original or upload a clearer version.
                      </span>
                    </div>
                  ) : null}
                  {canUpload && !readOnly ? (
                    <label className="mt-3 flex min-w-0 w-full flex-col gap-1 text-sm sm:max-w-md">
                      <span className="font-medium">Upload a new immutable version</span>
                      <Input
                        aria-label={`New version for ${version.display_name}`}
                        type="file"
                        accept={DOCUMENT_ACCEPT}
                        onChange={(event) => {
                          const nextFile = event.target.files?.[0];
                          if (!nextFile) return;
                          const err = documentFileError(nextFile);
                          if (err) {
                            toast.error(err);
                            event.target.value = "";
                            return;
                          }
                          newVersion.mutate({ document, file: nextFile });
                        }}
                      />
                    </label>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The server's blocking records from a refused retirement, when the error carries them. */
function blockersFrom(error: unknown): IpDocumentRetirementBlocker[] | null {
  if (!isApiErrorShape(error) || !error.data || typeof error.data !== "object") return null;
  const data = error.data as { code?: unknown; blockers?: unknown };
  return data.code === "ip_document_retirement_blocked" && Array.isArray(data.blockers)
    ? (data.blockers as IpDocumentRetirementBlocker[])
    : null;
}

function RetireDocumentPanel({
  document,
  onCancel,
  onRetired,
}: {
  document: IpDocument;
  onCancel: () => void;
  onRetired: () => Promise<void>;
}) {
  const panelId = `ip-document-retire-${document.id}`;
  const reasonId = `${panelId}-reason`;
  const reasonHelpId = `${reasonId}-help`;
  const reasonErrorId = `${reasonId}-error`;
  const blockedNoteId = `${panelId}-blocked`;
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const reasonGroup = useRef<HTMLDivElement>(null);
  const preview = useQuery({
    queryKey: ["ip", "documents", document.id, "retirement"],
    queryFn: () => fetchIpDocumentRetirement(document.id),
    staleTime: 0,
  });
  const retire = useMutation({
    mutationFn: () => {
      const trimmed = reason.trim();
      if (trimmed.length < 10) throw new Error("Give a reason of at least 10 characters.");
      return retireIpDocument({
        documentId: document.id,
        expectedCurrentVersion: preview.data?.current_version ?? document.current_version,
        reason: trimmed,
      });
    },
    onSuccess: async () => {
      toast.success("Document retired. It stays readable in history and is no longer offered as evidence.");
      await onRetired();
    },
    onError: async (error) => {
      if (blockersFrom(error)) {
        // A record started relying on it since the check: show the fresh list.
        await preview.refetch();
        return;
      }
      const issue = isApiErrorShape(error)
        ? apiValidationIssues(error.data).find((row) => row.loc.includes("reason"))
        : undefined;
      if (issue || (error instanceof Error && error.message.startsWith("Give a reason"))) {
        setReasonError(issue ? issue.msg.replace(/^Value error, /, "") : (error as Error).message);
        return;
      }
      toast.error(apiErrorMessage(error, "The document was not retired."));
    },
  });
  const data = preview.data;
  const blockers = data?.blockers ?? [];
  const blocked = !!data && (!data.may_retire || blockers.length > 0 || data.already_retired);
  const reasonReady = !!data && !preview.isError && !blocked;
  // The panel opens under the Retire button, which on a phone is often the last
  // thing on screen. Bring the panel into view when it opens and when the
  // reliance check settles, then the reason field and its error once ready.
  useEffect(() => {
    const panel = panelRef.current;
    const target = reasonReady ? reasonGroup.current : panel;
    if (!panel || !target) return;
    const { activeElement, body } = panel.ownerDocument;
    // The check can finish after the user moves on. Do not pull them back.
    if (activeElement && activeElement !== body
      && activeElement.getAttribute("aria-controls") !== panelId
      && !panel.contains(activeElement)) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [panelId, preview.status, reasonError, reasonReady]);
  return (
    <section
      ref={panelRef}
      id={panelId}
      aria-label={`Retire ${document.title}`}
      className="mt-3 flex min-w-0 flex-col gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm"
    >
      <p className="font-semibold">Retire this document</p>
      <p className="text-[var(--color-mute)]">
        Retiring keeps the file, its versions and its audit trail. It stops the document being
        offered or accepted as evidence anywhere in the IP workspace.
      </p>
      {preview.isPending ? (
        <p role="status">Checking which records rely on this document…</p>
      ) : preview.isError ? (
        <QueryErrorState
          error={preview.error}
          title="Could not check which records rely on this document"
          onRetry={() => preview.refetch()}
        />
      ) : data && !data.may_retire ? (
        <p id={blockedNoteId} role="status">{data.permission_reason}</p>
      ) : data?.already_retired ? (
        <p id={blockedNoteId} role="status">This document is already retired.</p>
      ) : blockers.length ? (
        <div id={blockedNoteId} role="status" className="flex min-w-0 flex-col gap-2">
          <p>
            {blockers.length === 1
              ? "1 record still relies on this document as evidence. Release it first:"
              : `${blockers.length} records still rely on this document as evidence. Release them first:`}
          </p>
          <ul className="flex min-w-0 flex-col gap-2" data-testid="ip-document-retirement-blockers">
            {blockers.map((blocker, index) => (
              <li
                key={`${blocker.kind}-${blocker.record_id}-${index}`}
                className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-2"
              >
                <p className="break-words font-medium">
                  {blocker.label}
                  {blocker.status ? ` · ${enumLabel(blocker.status)}` : ""}
                </p>
                {blocker.docket_title ? (
                  <p className="break-words text-xs text-[var(--color-mute)]">On {blocker.docket_title}</p>
                ) : null}
                <p className="break-words text-xs">
                  {blocker.resolution}{" "}
                  {internalAppHref(blocker.href) ? (
                    <Link className="font-semibold text-[var(--color-brand-700)] underline" href={internalAppHref(blocker.href) as string}>
                      Open
                    </Link>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div ref={reasonGroup} className="flex min-w-0 scroll-my-4 flex-col gap-1">
          <Label htmlFor={reasonId}>Reason for retiring</Label>
          <Textarea
            id={reasonId}
            value={reason}
            rows={2}
            maxLength={1000}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? `${reasonErrorId} ${reasonHelpId}` : reasonHelpId}
            onChange={(event) => {
              setReason(event.target.value);
              setReasonError(null);
            }}
          />
          <p id={reasonHelpId} className="text-xs text-[var(--color-mute)]">
            At least 10 characters. Recorded in the audit trail with your name.
          </p>
          {reasonError ? (
            <p id={reasonErrorId} role="alert" className="text-xs text-[var(--color-danger-text)]">
              {reasonError}
            </p>
          ) : null}
        </div>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => retire.mutate()}
          disabled={!data || blocked || retire.isPending}
          aria-describedby={blocked ? blockedNoteId : undefined}
        >
          {retire.isPending ? "Retiring…" : "Retire document"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

function TaxonomyPlaceholder({ loading, ready }: { loading: boolean; ready: boolean }) {
  return (
    <option value="" disabled>
      {loading ? "Loading classifications…" : ready ? "Choose a classification" : "No classifications available"}
    </option>
  );
}

function TaxonomyStatus({
  state,
  error,
  onRetry,
  canConfigure,
  seeding,
  seedError,
  onSeed,
}: {
  state: "loading" | "empty" | "inactive" | "error";
  error: unknown;
  onRetry: () => unknown;
  canConfigure: boolean;
  seeding: boolean;
  seedError: unknown;
  onSeed: () => void;
}) {
  if (state === "loading") {
    return (
      <p id={TAXONOMY_STATUS_ID} role="status" className="text-sm text-[var(--color-mute)]">
        Loading document classifications…
      </p>
    );
  }
  if (state === "error") {
    return (
      <div id={TAXONOMY_STATUS_ID}>
        <QueryErrorState
          error={error}
          title="Could not load document classifications"
          onRetry={onRetry}
        />
      </div>
    );
  }
  return (
    <div
      id={TAXONOMY_STATUS_ID}
      role="status"
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--color-line)] p-4 text-sm text-[var(--color-warning-700)]"
    >
      <p className="font-semibold">
        {state === "empty"
          ? "No document classifications are configured"
          : "Every document classification is inactive"}
      </p>
      <p>
        Uploads, alias imports and bulk reclassification need at least one active
        classification, so they stay disabled until one exists.
      </p>
      {state === "inactive" ? (
        <p>Ask an IP workspace admin to reactivate a classification for this workspace.</p>
      ) : canConfigure ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="button" size="sm" onClick={onSeed} disabled={seeding}>
            {seeding ? "Loading standard classifications…" : "Load standard classifications"}
          </Button>
          <span className="text-xs">
            Adds the CaseOps trademark document categories. You can rename or deactivate them later.
          </span>
        </div>
      ) : (
        <p>Ask an IP workspace admin to load the standard document classifications.</p>
      )}
      {seedError ? (
        <p role="alert" className="text-[var(--color-danger-800)]">
          {apiErrorMessage(seedError, "Standard classifications could not be loaded.")}
        </p>
      ) : null}
    </div>
  );
}
