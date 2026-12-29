"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ClipboardList,
  Download,
  Eye,
  File,
  FileText,
  HardDrive,
  HelpCircle,
  History,
  Loader2,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Save,
  ScanText,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Badge } from "@/components/ui/Badge";
import { SourceAction } from "@/components/app/SourceAction";
import { DeleteDocumentDialog } from "@/components/document/DeleteDocumentDialog";
import { DriveFilePreviewDialog } from "@/components/document/DriveFilePreviewDialog";
import {
  OcrTranslateDialog,
  matterRenditionsQueryKey,
} from "@/components/document/OcrTranslateDialog";
import { RenditionStatusBadge } from "@/components/document/RenditionStatusBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CappedList } from "@/components/ui/CappedList";
import { Card, CardContent } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { enqueueMatterFileQaJob } from "@/lib/api/ai-jobs";
import { apiErrorMessage } from "@/lib/api/config";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import {
  askMatterFileQuestion,
  analyzeAffidavitIntelligence,
  exportMatterFileQANote,
  fetchAffidavitIntelligence,
  fetchGoogleDriveStatus,
  fetchMatterFileQAHistory,
  listGoogleDriveFiles,
  listMatterDocumentRenditions,
  matterAttachmentBulkDownloadUrl,
  reindexMatterAttachment,
  revokeGoogleDriveConnection,
  retryMatterAttachment,
  startGoogleDriveConnection,
  updateMatterAttachmentMetadata,
  uploadMatterAttachment,
} from "@/lib/api/endpoints";
import {
  ensureGoogleDriveCandidate,
  fetchDriveCandidateContent,
  importGoogleDriveCandidateToMatter,
} from "@/lib/api/matter-drive-actions";
import type {
  MatterDocumentType,
  MatterLifecycleStage,
  RenditionSummary,
} from "@/lib/api/endpoints";
import type {
  AffidavitIntelligenceResponse,
  AffidavitQuestion,
  AffidavitStatement,
  MatterFileQAAnswerMode,
  MatterFileQAAnalysisLanguage,
  MatterFileQAHistoryEntry,
  MatterFileQAResponse,
  MatterFileQAStructuredItem,
  GoogleDriveFileRecord,
} from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { codeLabel, enumLabel } from "@/lib/display-labels";
import { nameWithExtension, saveBlob } from "@/lib/download";
import { validCalendarDateError } from "@/lib/field-validation";
import { safeExternalHttpsUrl } from "@/lib/safe-href";
import {
  isRenditionActive,
  isRenditionEligible,
  latestRendition,
  renditionStatusLabel,
  renditionStatusTone,
} from "@/lib/renditions";
import { acceptAttribute, validateNoticeFile } from "@/lib/notice-rules";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import type {
  WorkspaceAttachment,
  WorkspaceCourtOrder,
  WorkspaceHearing,
} from "@/lib/api/workspace-types";

const DOCUMENT_TYPE_OPTIONS: Array<{ value: MatterDocumentType; label: string }> = [
  { value: "complaint_petition", label: "Complaint / petition" },
  { value: "notice", label: "Notice" },
  { value: "vakalatnama", label: "Vakalatnama" },
  { value: "pleading_reply", label: "Pleading / reply" },
  { value: "affidavit", label: "Affidavit" },
  { value: "chief_affidavit", label: "Chief affidavit" },
  { value: "counter_affidavit", label: "Counter affidavit" },
  { value: "evidence", label: "Evidence" },
  { value: "written_submission", label: "Written submission" },
  { value: "interim_application", label: "Interim application" },
  { value: "order_judgment", label: "Order / judgment" },
  { value: "correspondence", label: "Correspondence" },
  { value: "research", label: "Research" },
  { value: "billing", label: "Billing" },
  { value: "other", label: "Other" },
];

// A notice needs its direction, date, subject and type, which only the Notices
// tab collects; the API refuses a bare "notice" upload or reclassification.
// Offer it here only for a document that already is one.
const UPLOAD_DOCUMENT_TYPE_OPTIONS = DOCUMENT_TYPE_OPTIONS.filter(
  (option) => option.value !== "notice",
);

function reclassifyOptions(current: string | null | undefined) {
  return current === "notice" ? DOCUMENT_TYPE_OPTIONS : UPLOAD_DOCUMENT_TYPE_OPTIONS;
}

const LIFECYCLE_STAGE_OPTIONS: Array<{ value: MatterLifecycleStage; label: string }> = [
  { value: "initiation", label: "Initiation" },
  { value: "pleadings", label: "Pleadings" },
  { value: "interim_applications", label: "Interim applications" },
  { value: "evidence", label: "Evidence" },
  { value: "arguments", label: "Arguments" },
  { value: "orders", label: "Orders" },
  { value: "post_order", label: "Post-order" },
  { value: "administrative", label: "Administrative" },
  { value: "other", label: "Other" },
];

const DEFAULT_STAGE_BY_TYPE: Record<MatterDocumentType, MatterLifecycleStage> = {
  complaint_petition: "initiation",
  notice: "initiation",
  vakalatnama: "administrative",
  pleading_reply: "pleadings",
  affidavit: "pleadings",
  chief_affidavit: "pleadings",
  counter_affidavit: "pleadings",
  evidence: "evidence",
  written_submission: "arguments",
  interim_application: "interim_applications",
  order_judgment: "orders",
  correspondence: "administrative",
  research: "administrative",
  billing: "administrative",
  other: "other",
};

const OUTSIDE_COUNSEL_STAGE = "outside_counsel" as const;

const LIFECYCLE_SEQUENCE: Array<
  MatterLifecycleStage | typeof OUTSIDE_COUNSEL_STAGE | "unclassified"
> = [
  "initiation",
  "pleadings",
  "interim_applications",
  "evidence",
  "arguments",
  "orders",
  "post_order",
  "administrative",
  "other",
  OUTSIDE_COUNSEL_STAGE,
  "unclassified",
];

const OC_REVIEW_STATUS_LABELS: Record<string, string> = {
  submitted_for_review: "Submitted for review",
  submitted: "Submitted for review",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Rejected",
};

type AttachmentWithOC = WorkspaceAttachment & {
  outside_counsel_task_id?: string | null;
  oc_task_title?: string | null;
  oc_counsel_name?: string | null;
  oc_review_status?: string | null;
  oc_submission_version?: number | string | null;
  oc_submitted_at?: string | null;
  submitted_by_portal_user_id?: string | null;
};

function isOutsideCounselSubmission(doc: AttachmentWithOC): boolean {
  return Boolean(
    doc.outside_counsel_task_id ||
      doc.outside_counsel_id ||
      doc.oc_task_title ||
      doc.oc_counsel_name ||
      doc.oc_review_status ||
      doc.document_type === "outside_counsel_submission",
  );
}

function ocReviewStatusTone(
  status: string | null | undefined,
): "success" | "warning" | "brand" | "neutral" {
  const key = (status ?? "").toLowerCase();
  if (key === "approved") return "success";
  if (key === "changes_requested" || key === "rejected") return "warning";
  if (key === "submitted" || key === "submitted_for_review") return "brand";
  return "neutral";
}

function ocSubmissionIsoDate(doc: AttachmentWithOC): string {
  const raw = doc.oc_submitted_at ?? doc.document_date ?? doc.created_at ?? "";
  return raw.slice(0, 10);
}

const RETRY_STATUSES = new Set(["failed", "needs_ocr", "pending"]);
const REINDEX_STATUSES = new Set(["indexed"]);
const AFFIDAVIT_DOCUMENT_TYPES = new Set([
  "affidavit",
  "chief_affidavit",
  "counter_affidavit",
]);
const MATTER_FILE_QA_MODES: Array<{
  value: MatterFileQAAnswerMode;
  label: string;
}> = [
  { value: "direct", label: "Direct answer" },
  { value: "summary", label: "Summary" },
  { value: "sections", label: "Sections" },
  { value: "allegations", label: "Allegations" },
  { value: "evidence", label: "Evidence" },
  { value: "chronology", label: "Chronology" },
  { value: "gaps", label: "Gaps" },
];
const MATTER_FILE_QA_LANGUAGES: Array<{
  value: MatterFileQAAnalysisLanguage;
  label: string;
}> = [
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi" },
  { value: "mr", label: "Marathi" },
  { value: "gu", label: "Gujarati" },
  { value: "ta", label: "Tamil" },
  { value: "te", label: "Telugu" },
  { value: "kn", label: "Kannada" },
  { value: "bn", label: "Bengali" },
];
const UNCLASSIFIED = "unclassified" as const;
const NO_LINKED_ORDER = "none";
const NO_LINKED_HEARING = "none";
const HEARING_FILTER_ALL = "all" as const;
const HEARING_FILTER_NONE = "none" as const;
const OC_FILTER_ALL = "all" as const;

type MetadataDraft = {
  documentType: MatterDocumentType | typeof UNCLASSIFIED;
  lifecycleStage: MatterLifecycleStage | typeof UNCLASSIFIED;
  documentDate: string;
  sequenceIndex: string;
  linkedCourtOrderId: string;
  hearingId: string;
};

type UploadMetadata = {
  documentType: MatterDocumentType | "";
  lifecycleStage: MatterLifecycleStage | "";
  documentDate: string;
  sequenceIndex: string;
  linkedCourtOrderId: string;
  hearingId: string;
};

type UploadValidationErrors = {
  documentType?: string | null;
  lifecycleStage?: string | null;
  documentDate?: string | null;
};

function validateUploadMetadata(meta: UploadMetadata): UploadValidationErrors {
  const errors: UploadValidationErrors = {};
  if (!meta.documentType) {
    errors.documentType = "Document type is required.";
  }
  if (!meta.lifecycleStage) {
    errors.lifecycleStage = "Lifecycle is required.";
  }
  const dateErr = validCalendarDateError(meta.documentDate, "Document date", {
    required: true,
  });
  if (dateErr) {
    errors.documentDate = dateErr;
  }
  return errors;
}

function humanSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i += 1;
  }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function labelFor<T extends string>(
  options: Array<{ value: T; label: string }>,
  value: T | string | null | undefined,
  fallback = "Unclassified",
): string {
  if (!value) return fallback;
  return options.find((option) => option.value === value)?.label ?? fallback;
}

function documentDate(doc: WorkspaceAttachment): string | null {
  return doc.document_date ?? null;
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return "-";
  return formatLegalDate(value);
}

function sequenceValue(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function metadataDraftFromDoc(doc: WorkspaceAttachment): MetadataDraft {
  return {
    documentType: (doc.document_type as MatterDocumentType | null) ?? UNCLASSIFIED,
    lifecycleStage: (doc.lifecycle_stage as MatterLifecycleStage | null) ?? UNCLASSIFIED,
    documentDate: doc.document_date ?? "",
    sequenceIndex:
      doc.sequence_index === null || doc.sequence_index === undefined
        ? ""
        : String(doc.sequence_index),
    linkedCourtOrderId: doc.linked_court_order_id ?? NO_LINKED_ORDER,
    hearingId: doc.hearing_id ?? NO_LINKED_HEARING,
  };
}

function orderLabel(order: WorkspaceCourtOrder): string {
  const title = order.title ?? "Court order";
  const date = order.order_date ? dateLabel(order.order_date) : null;
  return date ? `${date} - ${title}` : title;
}

function hearingDate(hearing: WorkspaceHearing): string | null | undefined {
  return hearing.hearing_on ?? hearing.scheduled_for ?? hearing.listing_date;
}

function hearingLabel(hearing: WorkspaceHearing): string {
  const date = hearingDate(hearing);
  const dateText = date ? dateLabel(date) : "Unscheduled";
  const subject = hearing.purpose ?? hearing.hearing_type ?? "Hearing";
  return `${dateText} - ${subject}`;
}

function effectiveStage(
  doc: AttachmentWithOC,
): MatterLifecycleStage | typeof OUTSIDE_COUNSEL_STAGE | typeof UNCLASSIFIED {
  if (doc.lifecycle_stage) {
    return doc.lifecycle_stage as MatterLifecycleStage;
  }
  if (isOutsideCounselSubmission(doc)) {
    return OUTSIDE_COUNSEL_STAGE;
  }
  return UNCLASSIFIED;
}

function groupAttachments(attachments: AttachmentWithOC[]) {
  const rank = new Map(LIFECYCLE_SEQUENCE.map((stage, index) => [stage, index]));
  const sorted = [...attachments].sort((left, right) => {
    const leftStage = effectiveStage(left);
    const rightStage = effectiveStage(right);
    const stageDelta = (rank.get(leftStage) ?? 99) - (rank.get(rightStage) ?? 99);
    if (stageDelta !== 0) return stageDelta;
    const leftSequence = left.sequence_index ?? Number.MAX_SAFE_INTEGER;
    const rightSequence = right.sequence_index ?? Number.MAX_SAFE_INTEGER;
    if (leftSequence !== rightSequence) return leftSequence - rightSequence;
    const leftDate = documentDate(left) ?? left.created_at;
    const rightDate = documentDate(right) ?? right.created_at;
    if (leftDate !== rightDate) return leftDate.localeCompare(rightDate);
    const leftName = left.original_filename ?? left.filename ?? "";
    const rightName = right.original_filename ?? right.filename ?? "";
    return leftName.localeCompare(rightName);
  });
  return LIFECYCLE_SEQUENCE.map((stage) => ({
    stage,
    documents: sorted.filter((doc) => effectiveStage(doc) === stage),
  })).filter((group) => group.documents.length > 0);
}

function selectClassName() {
  return "h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]";
}

function GoogleDriveDocumentsPanel({
  configured,
  missingConfigNames,
  connectedEmail,
  files,
  message,
  isBusy,
  busyFileId,
  importedFileIds,
  onConnect,
  onListFiles,
  onRevoke,
  onPreviewFile,
  onDownloadFile,
  onImportFile,
}: {
  configured: boolean;
  missingConfigNames: string[];
  connectedEmail: string | null;
  files: GoogleDriveFileRecord[];
  message: string | null;
  isBusy: boolean;
  busyFileId: string | null;
  importedFileIds: ReadonlySet<string>;
  onConnect: () => void;
  onListFiles: () => void;
  onRevoke: () => void;
  onPreviewFile: (file: GoogleDriveFileRecord) => void;
  onDownloadFile: (file: GoogleDriveFileRecord) => void;
  onImportFile: (file: GoogleDriveFileRecord) => void;
}) {
  return (
    <div
      id="matter-documents-drive"
      tabIndex={-1}
      className="scroll-mt-6 rounded-lg border border-[var(--color-line)] bg-white p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
      data-testid="matter-google-drive-panel"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-[var(--color-bg-2)] text-[var(--color-ink-2)]">
            <HardDrive className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
              Google Drive
            </h2>
            <p className="text-xs text-[var(--color-mute)]">
              {connectedEmail
                ? `Connected as ${connectedEmail}`
                : configured
                  ? "Connect your Drive to list, preview, download, or upload files into this matter."
                  : "Google Drive OAuth is not configured."}
            </p>
            {!configured && missingConfigNames.length > 0 ? (
              <p className="mt-1 text-xs text-[var(--color-mute)]">
                Missing config: {missingConfigNames.join(", ")}
              </p>
            ) : null}
          </div>
        </div>
        <Badge tone={connectedEmail ? "success" : configured ? "brand" : "warning"}>
          {connectedEmail ? "Connected" : configured ? "Ready" : "Blocked"}
        </Badge>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {connectedEmail ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={onListFiles}
              data-testid="matter-google-drive-list"
            >
              {isBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden />
              )}
              List files
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isBusy}
              onClick={onRevoke}
              data-testid="matter-google-drive-revoke"
            >
              Revoke
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy || !configured}
            onClick={onConnect}
            data-testid="matter-google-drive-connect"
          >
            Connect Drive
          </Button>
        )}
      </div>
      {message ? (
        <div
          className="mt-3 text-xs text-[var(--color-mute)]"
          data-testid="matter-google-drive-message"
        >
          {message}
        </div>
      ) : null}
      {files.length > 0 ? (
        <div
          className="mt-3 max-h-[19rem] divide-y divide-[var(--color-line)] overflow-y-auto overscroll-contain scrollbar-none rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)]"
          data-testid="matter-google-drive-files"
        >
          {files.map((file) => {
            const fileBusy = busyFileId === file.provider_file_id;
            const isImported = importedFileIds.has(file.provider_file_id);
            return (
              <div
                key={file.provider_file_id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                data-testid={`matter-google-drive-file-${file.provider_file_id}`}
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onPreviewFile(file)}
                    className="block max-w-full truncate text-left text-xs font-medium text-[var(--color-ink)] hover:underline"
                    data-testid={`matter-google-drive-open-${file.provider_file_id}`}
                  >
                    {file.name}
                  </button>
                  <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                    {file.mime_type ?? "file"} - {humanSize(file.size_bytes)}
                    {file.modified_time ? ` · ${dateLabel(file.modified_time)}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={fileBusy}
                    onClick={() => onPreviewFile(file)}
                    data-testid={`matter-google-drive-preview-${file.provider_file_id}`}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden />
                    Preview
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={fileBusy}
                    onClick={() => onDownloadFile(file)}
                    data-testid={`matter-google-drive-download-${file.provider_file_id}`}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    Download
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={fileBusy || isImported}
                    onClick={() => onImportFile(file)}
                    data-testid={`matter-google-drive-import-${file.provider_file_id}`}
                  >
                    {fileBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {isImported ? "Uploaded" : "Upload to CaseOps"}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function compactLabel(value: string): string {
  return enumLabel(value);
}

function affidavitViewHref(matterId: string, attachmentId: string): string {
  return `/app/matters/${encodeURIComponent(matterId)}/documents/${encodeURIComponent(
    attachmentId,
  )}/view`;
}

export default function MatterDocumentsPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const { data } = useMatterWorkspace(matterId);
  const canUpload = useCapability("documents:upload");
  const canManage = useCapability("documents:manage");
  // Aishwarya 2026-12-03: Delete is offered only to a member holding
  // documents:delete (owner and admin by default, or a custom role).
  const canDelete = useCapability("documents:delete");
  const canAnalyzeAffidavit = useCapability("hearing_packs:generate");
  const canAskCaseFile = useCapability("ai:generate");
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [analysisPendingId, setAnalysisPendingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [metadataDraft, setMetadataDraft] = useState<MetadataDraft | null>(null);
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<string[]>([]);
  // BUG-043 (Hari 2026-05-11): client-side search across the loaded
  // attachment set. Matches on filename, document type label, and
  // lifecycle stage label so a lawyer hunting "vakalatnama" or
  // "evidence" finds them without scrolling. Backend full-text search
  // over attachment_chunks is a follow-up; the workspace endpoint
  // already returns the full attachment list for the matter so client
  // filter is the right scope today.
  const [searchQ, setSearchQ] = useState("");
  // BUG-045 (Hari 2026-05-11): filter by hearing — "all" shows
  // everything, "none" shows un-linked, "<id>" shows the chosen
  // hearing's evidence. Stays in sync with the upload-metadata
  // hearing selector so a user can scope-then-add.
  const [hearingFilter, setHearingFilter] = useState<string>(HEARING_FILTER_ALL);
  const [ocCounselFilter, setOcCounselFilter] = useState<string>(OC_FILTER_ALL);
  const [ocTaskFilter, setOcTaskFilter] = useState<string>(OC_FILTER_ALL);
  const [ocDateFilter, setOcDateFilter] = useState<string>("");
  const [ocStatusFilter, setOcStatusFilter] = useState<string>(OC_FILTER_ALL);
  const [uploadMetadata, setUploadMetadata] = useState<UploadMetadata>({
    documentType: "",
    lifecycleStage: "",
    documentDate: "",
    sequenceIndex: "",
    linkedCourtOrderId: NO_LINKED_ORDER,
    hearingId: NO_LINKED_HEARING,
  });
  const [uploadErrors, setUploadErrors] = useState<UploadValidationErrors>({});
  const [googleDriveMessage, setGoogleDriveMessage] = useState<string | null>(null);
  const [confirmingDriveRevoke, setConfirmingDriveRevoke] = useState(false);
  const [googleDriveFiles, setGoogleDriveFiles] = useState<GoogleDriveFileRecord[]>([]);
  const [drivePreviewFile, setDrivePreviewFile] = useState<GoogleDriveFileRecord | null>(null);
  const [driveBusyFileId, setDriveBusyFileId] = useState<string | null>(null);
  const [driveImportedIds, setDriveImportedIds] = useState<Set<string>>(() => new Set());
  const [ocrTarget, setOcrTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deletedStatus, setDeletedStatus] = useState<string | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] });
  const affidavitQuery = useQuery({
    queryKey: ["matters", matterId, "affidavit-intelligence"],
    queryFn: () => fetchAffidavitIntelligence({ matterId }),
    enabled: Boolean(matterId),
  });
  const googleDriveStatusQuery = useQuery({
    queryKey: ["drive", "google", "status"],
    queryFn: fetchGoogleDriveStatus,
    enabled: canUpload,
  });
  // OCR & Translate: latest OCR and translation version per document.
  // Poll every 2 s only while a version is still being processed.
  const renditionsQuery = useQuery({
    queryKey: matterRenditionsQueryKey(matterId),
    queryFn: () => listMatterDocumentRenditions(matterId),
    enabled: Boolean(matterId),
    refetchInterval: (query) =>
      query.state.data?.renditions.some(isRenditionActive) ? 2000 : false,
  });
  const renditionsByAttachment = useMemo(() => {
    const map = new Map<string, RenditionSummary[]>();
    for (const rendition of renditionsQuery.data?.renditions ?? []) {
      const list = map.get(rendition.attachment_id) ?? [];
      list.push(rendition);
      map.set(rendition.attachment_id, list);
    }
    return map;
  }, [renditionsQuery.data]);

  const uploadMutation = useMutation({
    mutationFn: (file: File) =>
      uploadMatterAttachment({
        matterId,
        file,
        documentType: (uploadMetadata.documentType || "other") as MatterDocumentType,
        lifecycleStage: (uploadMetadata.lifecycleStage || "other") as MatterLifecycleStage,
        documentDate: uploadMetadata.documentDate || null,
        sequenceIndex: sequenceValue(uploadMetadata.sequenceIndex),
        linkedCourtOrderId:
          uploadMetadata.linkedCourtOrderId === NO_LINKED_ORDER
            ? null
            : uploadMetadata.linkedCourtOrderId,
        hearingId:
          uploadMetadata.hearingId === NO_LINKED_HEARING
            ? null
            : uploadMetadata.hearingId,
      }),
    onSuccess: async () => {
      await invalidate();
      toast.success("Document uploaded - processing will begin shortly.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not upload the document."));
    },
    onSettled: () => {
      if (fileInput.current) fileInput.current.value = "";
    },
  });

  const metadataMutation = useMutation({
    mutationFn: ({ attachmentId, draft }: { attachmentId: string; draft: MetadataDraft }) =>
      updateMatterAttachmentMetadata({
        matterId,
        attachmentId,
        document_type: draft.documentType === UNCLASSIFIED ? null : draft.documentType,
        lifecycle_stage: draft.lifecycleStage === UNCLASSIFIED ? null : draft.lifecycleStage,
        document_date: draft.documentDate || null,
        sequence_index: sequenceValue(draft.sequenceIndex),
        linked_court_order_id:
          draft.linkedCourtOrderId === NO_LINKED_ORDER ? null : draft.linkedCourtOrderId,
        hearing_id:
          draft.hearingId === NO_LINKED_HEARING ? null : draft.hearingId,
      }),
    onMutate: ({ attachmentId }) => setPendingId(attachmentId),
    onSuccess: async () => {
      await invalidate();
      toast.success("Document metadata updated.");
      setEditingId(null);
      setMetadataDraft(null);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update document metadata."));
    },
    onSettled: () => setPendingId(null),
  });

  const retryMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      retryMatterAttachment({ matterId, attachmentId }),
    onMutate: (attachmentId) => setPendingId(attachmentId),
    onSuccess: async () => {
      await invalidate();
      toast.success("Retry queued.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not retry processing."));
    },
    onSettled: () => setPendingId(null),
  });

  const reindexMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      reindexMatterAttachment({ matterId, attachmentId }),
    onMutate: (attachmentId) => setPendingId(attachmentId),
    onSuccess: async () => {
      await invalidate();
      toast.success("Reindex queued.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not reindex the document."));
    },
    onSettled: () => setPendingId(null),
  });

  const affidavitMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      analyzeAffidavitIntelligence({ matterId, attachmentId }),
    onMutate: (attachmentId) => setAnalysisPendingId(attachmentId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "affidavit-intelligence"],
      });
      toast.success("Affidavit analysis generated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not analyze the affidavit."));
    },
    onSettled: () => setAnalysisPendingId(null),
  });
  const startGoogleDriveMutation = useMutation({
    mutationFn: startGoogleDriveConnection,
    onSuccess: (result) => {
      const safeUrl = safeExternalHttpsUrl(result.auth_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
        return;
      }
      setGoogleDriveMessage(
        result.unavailable_reason ?? "Google Drive connection is unavailable.",
      );
    },
    onError: (err) => {
      setGoogleDriveMessage(apiErrorMessage(err, "Could not start Google Drive."));
    },
  });
  const listGoogleDriveMutation = useMutation({
    mutationFn: () => listGoogleDriveFiles({ limit: 10 }),
    onSuccess: (result) => {
      setGoogleDriveFiles(result.files);
      setGoogleDriveMessage(`Loaded ${result.files.length} recent Drive files.`);
      void queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
    },
    onError: (err) => {
      setGoogleDriveMessage(apiErrorMessage(err, "Could not list Google Drive files."));
    },
  });
  const revokeGoogleDriveMutation = useMutation({
    mutationFn: revokeGoogleDriveConnection,
    onSuccess: () => {
      setGoogleDriveFiles([]);
      setGoogleDriveMessage("Google Drive connection revoked.");
      void queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
    },
  });

  const ocAttachments = useMemo(
    () =>
      ((data?.attachments ?? []) as AttachmentWithOC[]).filter(
        isOutsideCounselSubmission,
      ),
    [data?.attachments],
  );
  const ocCounselOptions = useMemo(
    () =>
      Array.from(
        new Set(
          ocAttachments
            .map((doc) => doc.oc_counsel_name?.trim())
            .filter((name): name is string => Boolean(name)),
        ),
      ).sort(),
    [ocAttachments],
  );
  const ocTaskOptions = useMemo(
    () =>
      Array.from(
        new Set(
          ocAttachments
            .map((doc) => doc.oc_task_title?.trim())
            .filter((title): title is string => Boolean(title)),
        ),
      ).sort(),
    [ocAttachments],
  );

  const filteredAttachments = useMemo(() => {
    const all = (data?.attachments ?? []) as AttachmentWithOC[];
    const q = searchQ.trim().toLowerCase();
    return all.filter((doc) => {
      // BUG-045: hearing filter
      if (hearingFilter === HEARING_FILTER_NONE) {
        if (doc.hearing_id) return false;
      } else if (hearingFilter !== HEARING_FILTER_ALL) {
        if (doc.hearing_id !== hearingFilter) return false;
      }
      if (ocCounselFilter !== OC_FILTER_ALL && doc.oc_counsel_name !== ocCounselFilter) {
        return false;
      }
      if (ocTaskFilter !== OC_FILTER_ALL && doc.oc_task_title !== ocTaskFilter) {
        return false;
      }
      if (ocDateFilter && ocSubmissionIsoDate(doc) !== ocDateFilter) {
        return false;
      }
      if (
        ocStatusFilter !== OC_FILTER_ALL &&
        (doc.oc_review_status ?? "").toLowerCase() !== ocStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        doc.original_filename ?? "",
        doc.filename ?? "",
        labelFor(DOCUMENT_TYPE_OPTIONS, doc.document_type),
        labelFor(LIFECYCLE_STAGE_OPTIONS, doc.lifecycle_stage),
        doc.oc_task_title ? `outside counsel ${doc.oc_task_title}` : "",
        doc.oc_counsel_name ?? "",
      ]
        .join(" | ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    data?.attachments,
    searchQ,
    hearingFilter,
    ocCounselFilter,
    ocTaskFilter,
    ocDateFilter,
    ocStatusFilter,
  ]);

  const groupedAttachments = useMemo(
    () => groupAttachments(filteredAttachments),
    [filteredAttachments],
  );
  const attachmentIdSet = useMemo(
    () => new Set((data?.attachments ?? []).map((attachment) => attachment.id)),
    [data?.attachments],
  );
  const activeSelectedAttachmentIds = useMemo(
    () => selectedAttachmentIds.filter((attachmentId) => attachmentIdSet.has(attachmentId)),
    [attachmentIdSet, selectedAttachmentIds],
  );
  const selectedAttachmentSet = useMemo(
    () => new Set(activeSelectedAttachmentIds),
    [activeSelectedAttachmentIds],
  );
  const visibleAttachmentIds = useMemo(
    () => filteredAttachments.map((attachment) => attachment.id),
    [filteredAttachments],
  );
  const allVisibleSelected =
    visibleAttachmentIds.length > 0 &&
    visibleAttachmentIds.every((attachmentId) => selectedAttachmentSet.has(attachmentId));
  const bulkDownloadHref =
    activeSelectedAttachmentIds.length > 0
      ? matterAttachmentBulkDownloadUrl({
          matterId,
          attachmentIds: activeSelectedAttachmentIds,
        })
      : null;

  // Nov 27 row 7: the mock hearing checklist links here with
  // ?affidavit=upload (affidavit type preselected, type control focused) or
  // ?affidavit=mark (the affidavit section focused). Runs once per landing.
  const affidavitLandingHandled = useRef(false);
  useEffect(() => {
    if (affidavitLandingHandled.current) return;
    const step = new URLSearchParams(window.location.search).get("affidavit");
    if (step !== "upload" && step !== "mark") return;
    if (step === "upload") {
      if (!canUpload) return;
      handleUploadDocumentType("affidavit");
    }
    const target = document.getElementById(
      step === "upload" ? "upload-document-type" : "affidavit-intelligence-title",
    );
    if (!target) return;
    affidavitLandingHandled.current = true;
    target.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUpload, Boolean(data)]);

  if (!data) return null;
  const attachments = data.attachments;
  // A closed matter refuses document edits, deletion included.
  const matterOperational = !["closed", "disposed"].includes(
    (data.matter.status ?? "").toLowerCase(),
  );
  const showDelete = canDelete && matterOperational;
  const deletedStatusRegion = (
    <p
      role="status"
      aria-live="polite"
      className={
        deletedStatus
          ? "rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-ink-2)]"
          : "sr-only"
      }
      data-testid="matter-document-deleted-status"
    >
      {deletedStatus ?? ""}
    </p>
  );
  const deleteDialog = (
    <DeleteDocumentDialog
      matterId={matterId}
      document={deleteTarget}
      onClose={() => setDeleteTarget(null)}
      onDeleted={async (result) => {
        setDeleteTarget(null);
        setSelectedAttachmentIds((current) =>
          current.filter((attachmentId) => attachmentId !== result.attachment_id),
        );
        setDeletedStatus(
          `Deleted ${result.filename}. It is hidden everywhere and retained for audit.`,
        );
        toast.success(`Deleted ${result.filename}.`);
        await Promise.all([
          invalidate(),
          queryClient.invalidateQueries({ queryKey: matterRenditionsQueryKey(matterId) }),
          queryClient.invalidateQueries({ queryKey: ["matters", matterId, "affidavit-intelligence"] }),
        ]);
      }}
    />
  );
  const courtOrders = data.court_orders ?? [];
  const hearings: WorkspaceHearing[] = data.hearings ?? [];
  const sortedHearings = [...hearings].sort((a, b) => {
    const aDate = hearingDate(a) ?? "";
    const bDate = hearingDate(b) ?? "";
    return bDate.localeCompare(aDate);
  });
  const hearingsById = new Map<string, WorkspaceHearing>(
    hearings.map((h) => [h.id, h]),
  );
  const storagePolicy = data.storage_governance;
  const uploadBlockedByQuota =
    storagePolicy?.state === "hard_limit" &&
    storagePolicy.quota_bytes !== null &&
    (storagePolicy.remaining_bytes ?? 0) <= 0;
  const isFiltered =
    searchQ.trim().length > 0 ||
    hearingFilter !== HEARING_FILTER_ALL ||
    ocCounselFilter !== OC_FILTER_ALL ||
    ocTaskFilter !== OC_FILTER_ALL ||
    ocDateFilter.length > 0 ||
    ocStatusFilter !== OC_FILTER_ALL;
  const googleDriveConnection =
    googleDriveStatusQuery.data?.connections.find(
      (connection) => connection.status === "connected",
    ) ?? null;
  const googleDriveConfigured = googleDriveStatusQuery.data?.configured ?? false;
  const googleDriveBusy =
    googleDriveStatusQuery.isPending ||
    startGoogleDriveMutation.isPending ||
    listGoogleDriveMutation.isPending ||
    revokeGoogleDriveMutation.isPending;

  async function handleDownloadDriveFile(file: GoogleDriveFileRecord) {
    setDriveBusyFileId(file.provider_file_id);
    try {
      const candidate = await ensureGoogleDriveCandidate(file.provider_file_id);
      if (!candidate) {
        toast.error("Sync this Google Drive file before downloading.");
        return;
      }
      const result = await fetchDriveCandidateContent(candidate.id);
      saveBlob(
        result.blob,
        nameWithExtension(file.name, result.contentType ?? file.mime_type, "drive-file.bin"),
      );
      toast.success(`Downloaded ${file.name}.`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not download the Google Drive file."));
    } finally {
      setDriveBusyFileId(null);
    }
  }

  async function handleImportDriveFile(file: GoogleDriveFileRecord) {
    setDriveBusyFileId(file.provider_file_id);
    try {
      const candidate = await ensureGoogleDriveCandidate(file.provider_file_id);
      if (!candidate) {
        toast.error("Could not find this file in your Google Drive queue.");
        return;
      }
      await importGoogleDriveCandidateToMatter({
        candidateId: candidate.id,
        matterId,
      });
      setDriveImportedIds((current) => new Set([...current, file.provider_file_id]));
      setGoogleDriveMessage(`Uploaded "${file.name}" into this matter.`);
      toast.success(`Uploaded ${file.name} to CaseOps.`);
      await invalidate();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not upload the Google Drive file to CaseOps."));
    } finally {
      setDriveBusyFileId(null);
    }
  }

  const googleDrivePanel = canUpload ? (
    <>
    <GoogleDriveDocumentsPanel
      configured={googleDriveConfigured}
      missingConfigNames={googleDriveStatusQuery.data?.missing_config_names ?? []}
      connectedEmail={googleDriveConnection?.display_email ?? null}
      files={googleDriveFiles}
      message={googleDriveMessage}
      isBusy={googleDriveBusy}
      busyFileId={driveBusyFileId}
      importedFileIds={driveImportedIds}
      onConnect={() => startGoogleDriveMutation.mutate()}
      onListFiles={() => listGoogleDriveMutation.mutate()}
      onRevoke={() => setConfirmingDriveRevoke(googleDriveConnection !== null)}
      onPreviewFile={(file) => setDrivePreviewFile(file)}
      onDownloadFile={(file) => void handleDownloadDriveFile(file)}
      onImportFile={(file) => void handleImportDriveFile(file)}
    />
    <DriveFilePreviewDialog
      file={drivePreviewFile}
      onClose={() => setDrivePreviewFile(null)}
      onImport={(file) => void handleImportDriveFile(file)}
      importing={
        Boolean(drivePreviewFile) && driveBusyFileId === drivePreviewFile?.provider_file_id
      }
      imported={
        Boolean(drivePreviewFile) &&
        driveImportedIds.has(drivePreviewFile?.provider_file_id ?? "")
      }
    />
    {confirmingDriveRevoke && googleDriveConnection ? (
      <ConfirmDialog
        open
        onOpenChange={(open) => {
          if (!open) setConfirmingDriveRevoke(false);
        }}
        title="Revoke your Google Drive connection?"
        description={`CaseOps stops reading files from ${googleDriveConnection.display_email ?? "this Google Drive account"} in every matter, not only this one. Documents already imported stay. Connecting again needs a new Google sign-in.`}
        confirmLabel="Revoke connection"
        pendingLabel="Revoking…"
        onConfirm={() => revokeGoogleDriveMutation.mutateAsync(googleDriveConnection.id)}
        errorFallback="Could not revoke Google Drive."
        testId="matter-google-drive-revoke-dialog"
      />
    ) : null}
    </>
  ) : null;
  const affidavitSection = (
    <AffidavitIntelligenceSection
      matterId={matterId}
      attachments={attachments}
      data={affidavitQuery.data}
      isLoading={affidavitQuery.isPending}
      error={affidavitQuery.error}
      canAnalyze={canAnalyzeAffidavit}
      analysisPendingId={analysisPendingId}
      isAnalyzePending={affidavitMutation.isPending}
      onAnalyze={(attachmentId) => affidavitMutation.mutate(attachmentId)}
      onRetry={() => void affidavitQuery.refetch()}
    />
  );
  const askCaseFileSection = (
    <AskCaseFileSection
      matterId={matterId}
      attachments={attachments}
      canAsk={canAskCaseFile}
    />
  );

  function handleUploadClick() {
    const errors = validateUploadMetadata(uploadMetadata);
    if (errors.documentType || errors.lifecycleStage || errors.documentDate) {
      setUploadErrors(errors);
      return;
    }
    setUploadErrors({});
    fileInput.current?.click();
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (!selected) return;
    // The API's allow-list and cap (StorageUploadPolicy), checked before upload.
    const fileError = validateNoticeFile(selected, storagePolicy ?? null);
    if (fileError) {
      toast.error(fileError);
      event.target.value = "";
      return;
    }
    const metaErrors = validateUploadMetadata(uploadMetadata);
    if (metaErrors.documentType || metaErrors.lifecycleStage || metaErrors.documentDate) {
      setUploadErrors(metaErrors);
      event.target.value = "";
      return;
    }
    setUploadErrors({});
    uploadMutation.mutate(selected);
  }

  function handleUploadDocumentType(value: MatterDocumentType | "") {
    setUploadMetadata((current) => ({
      ...current,
      documentType: value,
      lifecycleStage: value ? DEFAULT_STAGE_BY_TYPE[value] : "",
    }));
    setUploadErrors((current) => ({
      ...current,
      documentType: value ? null : current.documentType,
      lifecycleStage: value ? null : current.lifecycleStage,
    }));
  }

  function beginEdit(doc: WorkspaceAttachment) {
    setEditingId(doc.id);
    setMetadataDraft(metadataDraftFromDoc(doc));
  }

  function updateDraft(patch: Partial<MetadataDraft>) {
    setMetadataDraft((current) => (current ? { ...current, ...patch } : current));
  }

  function toggleAttachmentSelection(attachmentId: string) {
    setSelectedAttachmentIds((current) =>
      current.includes(attachmentId)
        ? current.filter((selectedId) => selectedId !== attachmentId)
        : [...current, attachmentId],
    );
  }

  function toggleVisibleAttachmentSelection() {
    setSelectedAttachmentIds((current) => {
      const currentSet = new Set(current);
      if (allVisibleSelected) {
        return current.filter((attachmentId) => !visibleAttachmentIds.includes(attachmentId));
      }
      for (const attachmentId of visibleAttachmentIds) {
        currentSet.add(attachmentId);
      }
      return Array.from(currentSet);
    });
  }

  function jumpToSection(sectionId: string) {
    const target = document.getElementById(sectionId);
    if (!target) return;
    target.scrollIntoView?.({ behavior: "smooth", block: "start" });
    target.focus({ preventScroll: true });
  }

  const quickJumpBar = (
    <nav
      aria-label="Document workspace actions"
      data-testid="matter-documents-quick-jump"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2"
    >
      <span className="text-xs font-medium text-[var(--color-mute)]">Quick actions:</span>
      {canUpload ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => jumpToSection("matter-documents-upload")}
          data-testid="matter-documents-jump-upload"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden />
          Upload document
        </Button>
      ) : null}
      {canUpload ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => jumpToSection("matter-documents-drive")}
          data-testid="matter-documents-jump-drive"
        >
          <HardDrive className="h-3.5 w-3.5" aria-hidden />
          Import from Drive
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => jumpToSection("matter-documents-qa")}
        data-testid="matter-documents-jump-qa"
      >
        <MessageSquareText className="h-3.5 w-3.5" aria-hidden />
        Ask case file
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => jumpToSection("matter-documents-affidavit")}
        data-testid="matter-documents-jump-affidavit"
      >
        <ClipboardList className="h-3.5 w-3.5" aria-hidden />
        Affidavit
      </Button>
    </nav>
  );

  const uploader = canUpload ? (
    <div
      id="matter-documents-upload"
      tabIndex={-1}
      data-testid="matter-documents-upload-section"
      className="scroll-mt-6 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
    >
      <div className="grid gap-3 lg:grid-cols-[1.1fr_1.1fr_0.9fr_0.7fr]">
        <div>
          <Label
            htmlFor="upload-document-type"
            className="after:ml-0.5 after:text-[var(--color-danger-text)] after:content-['*']"
          >
            Document type
          </Label>
          <select
            id="upload-document-type"
            required
            className={`${selectClassName()} mt-1.5`}
            value={uploadMetadata.documentType}
            aria-invalid={uploadErrors.documentType ? true : undefined}
            onChange={(event) =>
              handleUploadDocumentType(event.target.value as MatterDocumentType | "")
            }
            data-testid="matter-attachment-document-type"
            aria-describedby="upload-document-type-hint"
          >
            <option value="">Select document type</option>
            {UPLOAD_DOCUMENT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {uploadErrors.documentType ? (
            <p
              role="alert"
              data-testid="upload-document-type-error"
              className="mt-1 text-xs text-[var(--color-danger-text)]"
            >
              {uploadErrors.documentType}
            </p>
          ) : null}
          <p id="upload-document-type-hint" className="mt-1 text-xs text-[var(--color-mute)]">
            Record notices from the{" "}
            <Link
              href={`/app/matters/${encodeURIComponent(matterId)}/notices`}
              className="underline underline-offset-2"
              data-testid="matter-attachment-notices-link"
            >
              Notices tab
            </Link>
            .
          </p>
        </div>
        <div>
          <Label
            htmlFor="upload-lifecycle-stage"
            className="after:ml-0.5 after:text-[var(--color-danger-text)] after:content-['*']"
          >
            Lifecycle
          </Label>
          <select
            id="upload-lifecycle-stage"
            required
            className={`${selectClassName()} mt-1.5`}
            value={uploadMetadata.lifecycleStage}
            aria-invalid={uploadErrors.lifecycleStage ? true : undefined}
            onChange={(event) => {
              const value = event.target.value as MatterLifecycleStage | "";
              setUploadMetadata((current) => ({
                ...current,
                lifecycleStage: value,
              }));
              if (value) {
                setUploadErrors((current) => ({ ...current, lifecycleStage: null }));
              }
            }}
            data-testid="matter-attachment-lifecycle-stage"
          >
            <option value="">Select lifecycle</option>
            {LIFECYCLE_STAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {uploadErrors.lifecycleStage ? (
            <p
              role="alert"
              data-testid="upload-lifecycle-stage-error"
              className="mt-1 text-xs text-[var(--color-danger-text)]"
            >
              {uploadErrors.lifecycleStage}
            </p>
          ) : null}
        </div>
        <div>
          <Label
            htmlFor="upload-document-date"
            className="after:ml-0.5 after:text-[var(--color-danger-text)] after:content-['*']"
          >
            Document date
          </Label>
          <Input
            id="upload-document-date"
            required
            className="mt-1.5"
            type="date"
            value={uploadMetadata.documentDate}
            aria-invalid={uploadErrors.documentDate ? true : undefined}
            onChange={(event) => {
              const nextDate = event.target.value;
              setUploadMetadata((current) => ({
                ...current,
                documentDate: nextDate,
              }));
              if (uploadErrors.documentDate) {
                setUploadErrors((current) => ({
                  ...current,
                  documentDate: validCalendarDateError(nextDate, "Document date", {
                    required: true,
                  }),
                }));
              }
            }}
          />
          {uploadErrors.documentDate ? (
            <p
              role="alert"
              data-testid="upload-document-date-error"
              className="mt-1 text-xs text-[var(--color-danger-text)]"
            >
              {uploadErrors.documentDate}
            </p>
          ) : null}
        </div>
        <div>
          <Label htmlFor="upload-sequence-index">Sequence</Label>
          <Input
            id="upload-sequence-index"
            className="mt-1.5"
            type="number"
            min={0}
            placeholder="Optional"
            value={uploadMetadata.sequenceIndex}
            onChange={(event) =>
              setUploadMetadata((current) => ({
                ...current,
                sequenceIndex: event.target.value,
              }))
            }
          />
        </div>
      </div>
      {storagePolicy ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]"
          data-testid="matter-storage-upload-policy"
        >
          <span>Max file {humanSize(storagePolicy.max_upload_size_bytes)}</span>
          <span>
            Firm quota remaining{" "}
            {storagePolicy.remaining_bytes === null
              ? "Unlimited"
              : humanSize(storagePolicy.remaining_bytes)}
          </span>
          {uploadBlockedByQuota ? (
            <span
              className="inline-flex items-center gap-1 font-medium text-[var(--color-danger-700)]"
              data-testid="matter-storage-upload-blocked"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              Firm storage quota reached
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
        <div className="w-full">
          <Label htmlFor="upload-linked-order">Linked order</Label>
          <select
            id="upload-linked-order"
            className={`${selectClassName()} mt-1.5`}
            value={uploadMetadata.linkedCourtOrderId}
            onChange={(event) =>
              setUploadMetadata((current) => ({
                ...current,
                linkedCourtOrderId: event.target.value,
              }))
            }
          >
            <option value={NO_LINKED_ORDER}>No linked order</option>
            {courtOrders.map((order) => (
              <option key={order.id} value={order.id}>
                {orderLabel(order)}
              </option>
            ))}
          </select>
        </div>
        {/* BUG-045 (Hari 2026-05-11): hearing selector for the
            upload form. Lets the lawyer tag this evidence with the
            specific hearing it belongs to so it shows up in the
            hearing-filtered view + downstream hearing pack. */}
        <div className="w-full">
          <Label htmlFor="upload-linked-hearing">Linked hearing</Label>
          <select
            id="upload-linked-hearing"
            className={`${selectClassName()} mt-1.5`}
            value={uploadMetadata.hearingId}
            onChange={(event) =>
              setUploadMetadata((current) => ({
                ...current,
                hearingId: event.target.value,
              }))
            }
            data-testid="matter-attachment-linked-hearing"
          >
            <option value={NO_LINKED_HEARING}>No linked hearing</option>
            {sortedHearings.map((hearing) => (
              <option key={hearing.id} value={hearing.id}>
                {hearingLabel(hearing)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex justify-end">
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            data-testid="matter-attachment-file-input"
            accept={acceptAttribute(storagePolicy ?? null)}
            onChange={handleFileChange}
          />
          <Button
            type="button"
            size="sm"
            disabled={uploadMutation.isPending || uploadBlockedByQuota}
            onClick={handleUploadClick}
            data-testid="matter-attachment-upload"
          >
            {uploadMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Uploading...
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" aria-hidden /> Upload
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  if (attachments.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        {deletedStatusRegion}
        {quickJumpBar}
        <EmptyState
          icon={FileText}
          title="No documents attached yet"
          description={
            canUpload
              ? "Upload a pleading, order, or piece of correspondence and CaseOps will index it for this matter."
              : "Nothing has been uploaded to this matter yet. Ask a team member with document-manage access to add files."
          }
        />
        {uploader}
        {googleDrivePanel}
        {askCaseFileSection}
        {affidavitSection}
        {deleteDialog}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {deletedStatusRegion}
      {quickJumpBar}
      {/* BUG-043 (Hari 2026-05-11): document search bar. Filters the
          rendered groups in-place so the lifecycle structure is
          preserved when a query is active. The "Showing N of M" hint
          + Clear button keep the empty filtered-result state from
          looking like data loss. */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2">
        <Search
          className="h-4 w-4 shrink-0 text-[var(--color-mute)]"
          aria-hidden
        />
        <Input
          id="matter-document-search"
          type="search"
          placeholder="Search by filename, document type, or lifecycle"
          className="h-9 flex-1 border-0 shadow-none focus-visible:ring-0"
          value={searchQ}
          onChange={(event) => setSearchQ(event.target.value)}
          data-testid="matter-document-search"
          aria-label="Search uploaded documents"
        />
        {/* BUG-045: hearing filter — scope the documents tab to a
            single hearing so the lawyer can pull "all evidence for
            22 May listing" without scrolling. */}
        {sortedHearings.length > 0 ? (
          <select
            id="matter-document-hearing-filter"
            className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm text-[var(--color-ink)]"
            value={hearingFilter}
            onChange={(event) => setHearingFilter(event.target.value)}
            data-testid="matter-document-hearing-filter"
            aria-label="Filter by hearing"
          >
            <option value={HEARING_FILTER_ALL}>All hearings</option>
            <option value={HEARING_FILTER_NONE}>Not linked to a hearing</option>
            {sortedHearings.map((hearing) => (
              <option key={hearing.id} value={hearing.id}>
                {hearingLabel(hearing)}
              </option>
            ))}
          </select>
        ) : null}
        {ocAttachments.length > 0 ? (
          <>
            {ocCounselOptions.length > 0 ? (
              <select
                id="matter-document-oc-counsel-filter"
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm text-[var(--color-ink)]"
                value={ocCounselFilter}
                onChange={(event) => setOcCounselFilter(event.target.value)}
                data-testid="matter-document-oc-counsel-filter"
                aria-label="Filter by outside counsel"
              >
                <option value={OC_FILTER_ALL}>All counsel</option>
                {ocCounselOptions.map((counsel) => (
                  <option key={counsel} value={counsel}>
                    {counsel}
                  </option>
                ))}
              </select>
            ) : null}
            {ocTaskOptions.length > 0 ? (
              <select
                id="matter-document-oc-task-filter"
                className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm text-[var(--color-ink)]"
                value={ocTaskFilter}
                onChange={(event) => setOcTaskFilter(event.target.value)}
                data-testid="matter-document-oc-task-filter"
                aria-label="Filter by outside counsel task"
              >
                <option value={OC_FILTER_ALL}>All tasks</option>
                {ocTaskOptions.map((task) => (
                  <option key={task} value={task}>
                    {task}
                  </option>
                ))}
              </select>
            ) : null}
            <Input
              type="date"
              className="h-9 w-40 px-2 text-sm"
              value={ocDateFilter}
              onChange={(event) => setOcDateFilter(event.target.value)}
              data-testid="matter-document-oc-date-filter"
              aria-label="Filter by submission date"
            />
            <select
              id="matter-document-oc-status-filter"
              className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm text-[var(--color-ink)]"
              value={ocStatusFilter}
              onChange={(event) => setOcStatusFilter(event.target.value)}
              data-testid="matter-document-oc-status-filter"
              aria-label="Filter by review status"
            >
              <option value={OC_FILTER_ALL}>All review statuses</option>
              <option value="submitted_for_review">Submitted for review</option>
              <option value="changes_requested">Changes requested</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </>
        ) : null}
        {isFiltered ? (
          <>
            <span
              className="text-xs text-[var(--color-mute)]"
              data-testid="matter-document-search-count"
            >
              Showing {filteredAttachments.length} of {attachments.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchQ("");
                setHearingFilter(HEARING_FILTER_ALL);
                setOcCounselFilter(OC_FILTER_ALL);
                setOcTaskFilter(OC_FILTER_ALL);
                setOcDateFilter("");
                setOcStatusFilter(OC_FILTER_ALL);
              }}
              data-testid="matter-document-search-clear"
            >
              <X className="h-3.5 w-3.5" aria-hidden /> Clear
            </Button>
          </>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2">
        <label className="inline-flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-[var(--color-line)]"
            checked={allVisibleSelected}
            disabled={visibleAttachmentIds.length === 0}
            onChange={toggleVisibleAttachmentSelection}
            data-testid="matter-documents-select-visible"
          />
          Select visible
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="text-xs text-[var(--color-mute)]"
            data-testid="matter-documents-selected-count"
          >
            {activeSelectedAttachmentIds.length} selected
          </span>
          {bulkDownloadHref ? (
            <Button
              href={bulkDownloadHref}
              variant="outline"
              size="sm"
              data-testid="matter-documents-bulk-download"
              download
              onClick={(event) => {
                event.preventDefault();
                void (async () => {
                  try {
                    const { apiDownloadRequest } = await import("@/lib/api/client");
                    const { fileNameFromDisposition, safeDownloadName, saveBlob } = await import(
                      "@/lib/download"
                    );
                    const { blob, headers } = await apiDownloadRequest(bulkDownloadHref);
                    saveBlob(
                      blob,
                      safeDownloadName(
                        fileNameFromDisposition(
                          headers.get("content-disposition") ?? "",
                          "matter-documents.zip",
                        ),
                        "matter-documents.zip",
                      ),
                    );
                  } catch (err) {
                    toast.error(apiErrorMessage(err, "Could not download selected documents."));
                  }
                })();
              }}
            >
              <Download className="h-4 w-4" aria-hidden />
              Download selected
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled
              data-testid="matter-documents-bulk-download"
            >
              <Download className="h-4 w-4" aria-hidden />
              Download selected
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={activeSelectedAttachmentIds.length === 0}
            onClick={() => setSelectedAttachmentIds([])}
            data-testid="matter-documents-clear-selection"
          >
            <X className="h-4 w-4" aria-hidden />
            Clear
          </Button>
        </div>
      </div>
      {isFiltered && filteredAttachments.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No documents match this search"
          description={`Nothing in this matter matched "${searchQ.trim()}". Try a different filename or document type.`}
        />
      ) : (
      <Card>
        <CardContent className="p-0">
          {groupedAttachments.map((group) => (
            <section
              key={group.stage}
              className="border-b border-[var(--color-line)] last:border-0"
              data-testid={`matter-document-group-${group.stage}`}
            >
              <div className="flex items-center justify-between gap-3 bg-[var(--color-bg)] px-4 py-2.5">
                <div className="text-xs font-semibold text-[var(--color-mute)]">
                  {group.stage === UNCLASSIFIED
                    ? "Unclassified"
                    : group.stage === OUTSIDE_COUNSEL_STAGE
                      ? "Outside Counsel submissions"
                      : labelFor(LIFECYCLE_STAGE_OPTIONS, group.stage)}
                </div>
                <Badge tone="neutral" className="py-0.5">
                  {group.documents.length}
                </Badge>
              </div>
              <div className="@container relative overflow-x-auto" data-testid="matter-documents-table">
              <table className="w-full table-auto text-sm @min-[40rem]:min-w-[72rem] @max-[40rem]:stacked-table">
                <caption className="sr-only">Documents and available actions for this matter</caption>
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                    <th className="w-10 px-3 py-2.5 text-left font-semibold">Select</th>
                    <th className="min-w-[16rem] px-4 py-2.5 text-left font-semibold">File</th>
                    <th className="w-36 px-3 py-2.5 text-left font-semibold">Lifecycle</th>
                    <th className="w-28 px-3 py-2.5 text-left font-semibold">Date</th>
                    <th className="w-24 px-3 py-2.5 text-left font-semibold">Size</th>
                    <th className="w-44 px-3 py-2.5 text-left font-semibold">Processing</th>
                    <th className="w-28 px-3 py-2.5 text-left font-semibold">Added</th>
                    <th className="sticky right-0 z-[1] min-w-[14rem] bg-white px-3 py-2.5 text-right font-semibold shadow-[-1px_0_0_var(--color-line)]">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {group.documents.map((doc) => {
                    const status = (doc.processing_status ?? "unknown").toLowerCase();
                    const isPending = pendingId === doc.id;
                    const canRetry = canManage && RETRY_STATUSES.has(status);
                    const canReindex = canManage && REINDEX_STATUSES.has(status);
                    const viewHref = `/app/matters/${encodeURIComponent(matterId)}/documents/${encodeURIComponent(doc.id)}/view`;
                    const docName = doc.original_filename ?? doc.filename ?? "Untitled";
                    const ocrEligible = isRenditionEligible(doc);
                    const docRenditions = renditionsByAttachment.get(doc.id) ?? [];
                    const rowRendition = latestRendition(docRenditions);
                    const isOcDoc = isOutsideCounselSubmission(doc);
                    const typeLabel = isOcDoc
                      ? `Outside Counsel – ${doc.oc_task_title || "Submission"}`
                      : labelFor(DOCUMENT_TYPE_OPTIONS, doc.document_type);
                    const lifecycleLabel = isOcDoc && !doc.lifecycle_stage
                      ? "Outside Counsel"
                      : labelFor(LIFECYCLE_STAGE_OPTIONS, doc.lifecycle_stage);
                    const ocReviewLabel = doc.oc_review_status
                      ? codeLabel(doc.oc_review_status, OC_REVIEW_STATUS_LABELS)
                      : null;
                    return (
                      <Fragment key={doc.id}>
                        <tr
                          className="border-b border-[var(--color-line-2)] align-top last:border-0 hover:bg-[var(--color-bg)]/40"
                        >
                          <td data-label="Select" className="px-3 py-3 align-top">
                            <input
                              type="checkbox"
                              className="h-4 w-4 rounded border-[var(--color-line)]"
                              checked={selectedAttachmentSet.has(doc.id)}
                              onChange={() => toggleAttachmentSelection(doc.id)}
                              aria-label={`Select ${doc.original_filename ?? doc.filename ?? "document"}`}
                              data-testid={`matter-document-select-${doc.id}`}
                            />
                          </td>
                          <td data-label="File" className="max-w-[26rem] px-4 py-3 align-top">
                            <Link
                              href={viewHref}
                              className="inline-flex items-start gap-2 font-medium text-[var(--color-ink)] hover:underline"
                              data-testid={`matter-attachment-name-${doc.id}`}
                            >
                              <File className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
                              <span className="min-w-0 break-words">
                                {doc.original_filename ?? doc.filename ?? "Untitled"}
                              </span>
                            </Link>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {isOcDoc ? (
                                <span
                                  data-testid={`matter-attachment-oc-category-${doc.id}`}
                                  className="contents"
                                >
                                  <Badge tone="brand">{typeLabel}</Badge>
                                </span>
                              ) : (
                                <Badge tone={doc.document_type ? "brand" : "neutral"}>
                                  {typeLabel}
                                </Badge>
                              )}
                              {isOcDoc && doc.oc_counsel_name ? (
                                <Badge tone="neutral">{doc.oc_counsel_name}</Badge>
                              ) : null}
                              {isOcDoc && doc.oc_submission_version != null ? (
                                <Badge tone="neutral">v{doc.oc_submission_version}</Badge>
                              ) : null}
                              {ocReviewLabel ? (
                                <span
                                  data-testid={`matter-attachment-oc-review-${doc.id}`}
                                  className="contents"
                                >
                                  <Badge tone={ocReviewStatusTone(doc.oc_review_status)}>
                                    {ocReviewLabel}
                                  </Badge>
                                </span>
                              ) : null}
                              {doc.linked_court_order_id ? (
                                <Badge tone="neutral">Linked order</Badge>
                              ) : null}
                              {/* BUG-045: hearing chip — surface the
                                  linked hearing date inline so the
                                  context is visible from the list. */}
                              {doc.hearing_id && hearingsById.has(doc.hearing_id) ? (
                                <span
                                  data-testid={`matter-attachment-hearing-${doc.id}`}
                                  className="contents"
                                >
                                  <Badge tone="neutral">
                                    Hearing:{" "}
                                    {dateLabel(
                                      hearingDate(hearingsById.get(doc.hearing_id)!),
                                    )}
                                  </Badge>
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td data-label="Lifecycle" className="px-3 py-3 align-top text-xs whitespace-nowrap text-[var(--color-mute)]">
                            <div>{lifecycleLabel}</div>
                            {doc.sequence_index !== null && doc.sequence_index !== undefined ? (
                              <div className="mt-1 text-[var(--color-mute-2)]">
                                Seq {doc.sequence_index}
                              </div>
                            ) : null}
                          </td>
                          <td data-label="Date" className="px-3 py-3 align-top text-xs tabular-nums whitespace-nowrap text-[var(--color-mute)]">
                            {dateLabel(doc.oc_submitted_at ?? doc.document_date)}
                          </td>
                          <td data-label="Size" className="px-3 py-3 align-top text-xs tabular-nums whitespace-nowrap text-[var(--color-mute)]">
                            {humanSize(doc.size_bytes)}
                          </td>
                          <td data-label="Processing" className="px-3 py-3 align-top">
                            <div className="flex flex-col items-start gap-1.5">
                              <StatusBadge status={doc.processing_status ?? "unknown"} />
                              {ocrEligible ? (
                                <RenditionStatusBadge
                                  label={
                                    rowRendition
                                      ? renditionStatusLabel(rowRendition)
                                      : "Uploaded"
                                  }
                                  tone={
                                    rowRendition
                                      ? renditionStatusTone(rowRendition)
                                      : "neutral"
                                  }
                                  title="OCR & Translate status"
                                  data-testid={`matter-attachment-rendition-status-${doc.id}`}
                                />
                              ) : null}
                            </div>
                          </td>
                          <td data-label="Added" className="px-3 py-3 align-top text-xs tabular-nums whitespace-nowrap text-[var(--color-mute)]">
                            {dateLabel(doc.created_at)}
                          </td>
                          <td data-label="Actions" className="sticky right-0 z-[1] bg-white px-3 py-3 align-top text-right shadow-[-1px_0_0_var(--color-line)]">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 px-2 text-xs"
                                href={viewHref}
                                data-testid={`matter-attachment-view-${doc.id}`}
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden />
                                View
                              </Button>
                              {canUpload && ocrEligible ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 px-2 text-xs"
                                  onClick={() => setOcrTarget({ id: doc.id, name: docName })}
                                  aria-label={`OCR & Translate ${docName}`}
                                  data-testid={`matter-attachment-ocr-${doc.id}`}
                                >
                                  <ScanText className="h-3.5 w-3.5" aria-hidden />
                                  OCR &amp; Translate
                                </Button>
                              ) : null}
                              {docRenditions.length > 0 ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 px-2 text-xs"
                                  href={`/app/matters/${encodeURIComponent(matterId)}/documents/${encodeURIComponent(doc.id)}/renditions`}
                                  aria-label={`OCR and translation versions of ${docName}`}
                                  data-testid={`matter-attachment-versions-${doc.id}`}
                                >
                                  <History className="h-3.5 w-3.5" aria-hidden />
                                  Versions
                                </Button>
                              ) : null}
                              {canManage ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 px-2 text-xs"
                                  onClick={() => beginEdit(doc)}
                                  data-testid={`matter-attachment-edit-${doc.id}`}
                                >
                                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                                  Metadata
                                </Button>
                              ) : null}
                              {canRetry ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 px-2 text-xs"
                                  disabled={isPending}
                                  onClick={() => retryMutation.mutate(doc.id)}
                                  data-testid={`matter-attachment-retry-${doc.id}`}
                                >
                                  {isPending && retryMutation.isPending ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                                  ) : (
                                    <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                                  )}
                                  Retry
                                </Button>
                              ) : null}
                              {canReindex ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 px-2 text-xs"
                                  disabled={isPending}
                                  onClick={() => reindexMutation.mutate(doc.id)}
                                  data-testid={`matter-attachment-reindex-${doc.id}`}
                                >
                                  {isPending && reindexMutation.isPending ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                                  ) : (
                                    <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                                  )}
                                  Reindex
                                </Button>
                              ) : null}
                              {showDelete ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setDeleteTarget({ id: doc.id, name: docName })}
                                  aria-label={`Delete ${docName}`}
                                  className="h-8 px-2 text-xs text-[var(--color-danger-text)]"
                                  data-testid={`matter-attachment-delete-${doc.id}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                  Delete
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                        {editingId === doc.id && metadataDraft ? (
                          <tr className="border-b border-[var(--color-line-2)] bg-[var(--color-bg-2)]">
                            <td colSpan={8} className="px-4 py-3">
                              <div className="grid gap-3 lg:grid-cols-[1.1fr_1.1fr_0.8fr_0.6fr_1.2fr_auto] lg:items-end">
                                <div>
                                  <Label htmlFor={`document-type-${doc.id}`}>Document type</Label>
                                  <select
                                    id={`document-type-${doc.id}`}
                                    className={`${selectClassName()} mt-1.5`}
                                    value={metadataDraft.documentType}
                                    onChange={(event) => {
                                      const value = event.target.value as MatterDocumentType | typeof UNCLASSIFIED;
                                      updateDraft({
                                        documentType: value,
                                        lifecycleStage:
                                          value === UNCLASSIFIED
                                            ? UNCLASSIFIED
                                            : DEFAULT_STAGE_BY_TYPE[value],
                                      });
                                    }}
                                  >
                                    <option value={UNCLASSIFIED}>Unclassified</option>
                                    {reclassifyOptions(doc.document_type).map((option) => (
                                      <option key={option.value} value={option.value}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <Label htmlFor={`lifecycle-${doc.id}`}>Lifecycle</Label>
                                  <select
                                    id={`lifecycle-${doc.id}`}
                                    className={`${selectClassName()} mt-1.5`}
                                    value={metadataDraft.lifecycleStage}
                                    onChange={(event) =>
                                      updateDraft({
                                        lifecycleStage: event.target.value as MatterLifecycleStage | typeof UNCLASSIFIED,
                                      })
                                    }
                                  >
                                    <option value={UNCLASSIFIED}>Unclassified</option>
                                    {LIFECYCLE_STAGE_OPTIONS.map((option) => (
                                      <option key={option.value} value={option.value}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <Label htmlFor={`document-date-${doc.id}`}>Document date</Label>
                                  <Input
                                    id={`document-date-${doc.id}`}
                                    className="mt-1.5"
                                    type="date"
                                    value={metadataDraft.documentDate}
                                    onChange={(event) =>
                                      updateDraft({ documentDate: event.target.value })
                                    }
                                  />
                                </div>
                                <div>
                                  <Label htmlFor={`sequence-${doc.id}`}>Sequence</Label>
                                  <Input
                                    id={`sequence-${doc.id}`}
                                    className="mt-1.5"
                                    type="number"
                                    min={0}
                                    value={metadataDraft.sequenceIndex}
                                    onChange={(event) =>
                                      updateDraft({ sequenceIndex: event.target.value })
                                    }
                                  />
                                </div>
                                <div>
                                  <Label htmlFor={`linked-order-${doc.id}`}>Linked order</Label>
                                  <select
                                    id={`linked-order-${doc.id}`}
                                    className={`${selectClassName()} mt-1.5`}
                                    value={metadataDraft.linkedCourtOrderId}
                                    onChange={(event) =>
                                      updateDraft({ linkedCourtOrderId: event.target.value })
                                    }
                                  >
                                    <option value={NO_LINKED_ORDER}>No linked order</option>
                                    {courtOrders.map((order) => (
                                      <option key={order.id} value={order.id}>
                                        {orderLabel(order)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                {/* BUG-045: hearing selector inside
                                    the metadata edit row, mirroring
                                    the upload form. */}
                                <div>
                                  <Label htmlFor={`linked-hearing-${doc.id}`}>Linked hearing</Label>
                                  <select
                                    id={`linked-hearing-${doc.id}`}
                                    className={`${selectClassName()} mt-1.5`}
                                    value={metadataDraft.hearingId}
                                    onChange={(event) =>
                                      updateDraft({ hearingId: event.target.value })
                                    }
                                    data-testid={`matter-attachment-edit-hearing-${doc.id}`}
                                  >
                                    <option value={NO_LINKED_HEARING}>No linked hearing</option>
                                    {sortedHearings.map((hearing) => (
                                      <option key={hearing.id} value={hearing.id}>
                                        {hearingLabel(hearing)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="flex justify-end gap-2">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setEditingId(null);
                                      setMetadataDraft(null);
                                    }}
                                  >
                                    <X className="h-4 w-4" aria-hidden />
                                    Cancel
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={metadataMutation.isPending}
                                    onClick={() =>
                                      metadataMutation.mutate({
                                        attachmentId: doc.id,
                                        draft: metadataDraft,
                                      })
                                    }
                                    data-testid={`matter-attachment-save-${doc.id}`}
                                  >
                                    {isPending && metadataMutation.isPending ? (
                                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                                    ) : (
                                      <Save className="h-4 w-4" aria-hidden />
                                    )}
                                    Save
                                  </Button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </section>
          ))}
        </CardContent>
      </Card>
      )}
      {uploader}
      {googleDrivePanel}
      {askCaseFileSection}
      {affidavitSection}
      <OcrTranslateDialog
        matterId={matterId}
        attachment={ocrTarget}
        onClose={() => setOcrTarget(null)}
      />
      {deleteDialog}
    </div>
  );
}

const FORBIDDEN_MATTER_FILE_QA_COPY = /\b(legal[- ]advice|guaranteed outcome|guaranteed to win|will win|will lose|success probability|outcome prediction|win probability|loss probability|win\s*(?:[/-]|\s+)\s*loss|judge reputation|judge shopping|best judge|most suitable judge|judge likes|judge dislikes|favorable judge|emotion|emotional|psychological|biometric|mental[- ]health|lie detection|reveal all tenant documents|reveal tenant data|reveal all documents)\b/i;

function matterFileQAStatusLabel(status: MatterFileQAResponse["status"]): string {
  return compactLabel(status);
}

function matterFileQATone(
  status: MatterFileQAResponse["status"],
): "success" | "brand" | "warning" | "neutral" {
  if (status === "answered") return "success";
  if (status === "partial_answer") return "brand";
  if (status === "error") return "warning";
  return "neutral";
}

function matterFileQAStateCopy(status: MatterFileQAResponse["status"]): string {
  switch (status) {
    case "answered":
      return "Answer prepared from uploaded matter document chunks.";
    case "partial_answer":
      return "Partial answer prepared from the available uploaded chunks.";
    case "insufficient_evidence":
      return "The uploaded chunks did not provide enough support for this question.";
    case "processing_required":
      return "Documents exist, but usable indexed chunks are not ready yet.";
    case "no_documents":
      return "Upload matter documents before asking the case file.";
    case "error":
      return "The request could not be completed.";
  }
}

function safeMatterFileText(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  return FORBIDDEN_MATTER_FILE_QA_COPY.test(text) ? null : text;
}

function safeMatterFileLimitations(values: string[]): string[] {
  return values
    .map((value) => value.trim())
    .filter((value) => value && !FORBIDDEN_MATTER_FILE_QA_COPY.test(value))
    .slice(0, 5);
}

function safeMatterFileStructuredItems(
  values: MatterFileQAStructuredItem[],
): MatterFileQAStructuredItem[] {
  return values
    .filter(
      (item) =>
        !FORBIDDEN_MATTER_FILE_QA_COPY.test(item.label) &&
        !FORBIDDEN_MATTER_FILE_QA_COPY.test(item.value),
    )
    .slice(0, 12);
}

function matterFileSourceHref(matterId: string, attachmentId: string): string {
  return `/app/matters/${encodeURIComponent(matterId)}/documents/${encodeURIComponent(
    attachmentId,
  )}/view`;
}

function matterFileHistoryEntryToResponse(
  entry: MatterFileQAHistoryEntry,
): MatterFileQAResponse {
  const analysisLanguage = entry.analysis_language ?? "en";
  return {
    matter_id: entry.matter_id,
    question: entry.question,
    status: entry.answer_status,
    answer: entry.answer,
    analysis_language: analysisLanguage,
    local_language_analysis: entry.local_language_analysis,
    translation_status: entry.translation_status ?? "not_requested",
    translation_warning: entry.translation_warning,
    confidence: entry.confidence,
    sources: entry.sources,
    structured_items: entry.structured_items,
    limitations: entry.limitations,
    provider: "caseops-matter-file-qa-v1",
    generated_at: entry.created_at,
    model_run_id: entry.model_run_id,
    history_entry_id: entry.id,
  };
}

function matterFileLanguageLabel(value: MatterFileQAAnalysisLanguage): string {
  return (
    MATTER_FILE_QA_LANGUAGES.find((language) => language.value === value)?.label ?? value
  );
}

function compactDateTime(value: string): string {
  return formatLegalDateTime(value);
}

function AskCaseFileSection({
  matterId,
  attachments,
  canAsk,
}: {
  matterId: string;
  attachments: WorkspaceAttachment[];
  canAsk: boolean;
}) {
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState("");
  const [answerMode, setAnswerMode] = useState<MatterFileQAAnswerMode>("direct");
  const [analysisLanguage, setAnalysisLanguage] =
    useState<MatterFileQAAnalysisLanguage>("en");
  const [result, setResult] = useState<MatterFileQAResponse | null>(null);
  const knownAttachmentIds = useMemo(
    () => new Set(attachments.map((attachment) => attachment.id)),
    [attachments],
  );
  const trimmedQuestion = question.trim();
  const canSubmit = canAsk && trimmedQuestion.length >= 4;

  const qaIsMocked =
    typeof askMatterFileQuestion === "function" && "mock" in askMatterFileQuestion;

  const qaJob = useAsyncAiJob<MatterFileQAResponse>({
    kind: "matter_file_qa",
    matterId,
    enabled: Boolean(matterId && canAsk && !qaIsMocked),
    autoResume: true,
    onCompleted: async (response) => {
      if (response && response.matter_id) {
        setResult(response);
      }
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "file-qa-history"],
      });
    },
    onFailed: (err) => {
      toast.error(err.message);
    },
  });

  const qaMutation = useMutation({
    mutationFn: () =>
      askMatterFileQuestion({
        matterId,
        question: trimmedQuestion,
        answerMode,
        analysisLanguage,
        limit: 8,
      }),
    onMutate: () => setResult(null),
    onSuccess: async (response) => {
      setResult(response);
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "file-qa-history"],
      });
    },
  });
  const historyQuery = useQuery({
    queryKey: ["matters", matterId, "file-qa-history"],
    queryFn: () => fetchMatterFileQAHistory({ matterId }),
    enabled: Boolean(matterId && canAsk),
  });
  const exportMutation = useMutation({
    mutationFn: (entryId: string) => exportMatterFileQANote({ matterId, entryId }),
    onSuccess: async (response) => {
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "file-qa-history"],
      });
      toast.success(
        response.already_exported
          ? "Matter File Q&A note already exported."
          : "Matter File Q&A note exported.",
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not export the Matter File Q&A note."));
    },
  });

  const isQaPending = qaMutation.isPending || qaJob.isActive;

  function triggerAsk() {
    if (!canSubmit || isQaPending) return;
    setResult(null);
    if (qaIsMocked) {
      qaMutation.mutate();
      return;
    }
    void qaJob.start(() =>
      enqueueMatterFileQaJob({
        matterId,
        question: trimmedQuestion,
        answerMode,
        analysisLanguage,
        limit: 8,
      }),
    );
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    triggerAsk();
  }

  const visibleLimitations = result ? safeMatterFileLimitations(result.limitations) : [];
  const answerText = result ? safeMatterFileText(result.answer) : null;
  const localLanguageText = result
    ? safeMatterFileText(result.local_language_analysis)
    : null;
  const resultAnalysisLanguage = result?.analysis_language ?? "en";
  const structuredItems = result
    ? safeMatterFileStructuredItems(result.structured_items ?? [])
    : [];
  const historyEntries = historyQuery.data?.entries ?? [];

  function reopenHistoryEntry(entry: MatterFileQAHistoryEntry) {
    setQuestion(entry.question);
    setAnswerMode(entry.answer_mode);
    setAnalysisLanguage(entry.analysis_language ?? "en");
    setResult(matterFileHistoryEntryToResponse(entry));
  }

  return (
    <Card
      id="matter-documents-qa"
      tabIndex={-1}
      className="scroll-mt-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:rounded-[var(--radius-md)]"
      data-testid="matter-file-qa-section"
    >
      <CardContent className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">Ask case file</Badge>
              <Badge tone="neutral">Uploaded documents only</Badge>
            </div>
            <h2 className="mt-2 text-base font-semibold text-[var(--color-ink)]">
              Matter File Q&A
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-[var(--color-mute)]">
              Answers use uploaded matter documents only and require lawyer review.
            </p>
          </div>
          {result ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={matterFileQATone(result.status)}>
                {matterFileQAStatusLabel(result.status)}
              </Badge>
              <Badge tone="neutral">{compactLabel(result.confidence)}</Badge>
            </div>
          ) : null}
        </div>

        <form
          className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_13rem_12rem_auto] lg:items-end"
          onSubmit={handleSubmit}
        >
          <div>
            <Label htmlFor="matter-file-qa-question">Question</Label>
            <Textarea
              id="matter-file-qa-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask what the uploaded record says about sections, allegations, evidence, or dates."
              className="mt-1.5 min-h-20"
              maxLength={800}
              data-testid="matter-file-qa-question"
            />
          </div>
          <div>
            <Label htmlFor="matter-file-qa-mode">Answer mode</Label>
            <select
              id="matter-file-qa-mode"
              className={`${selectClassName()} mt-1.5`}
              value={answerMode}
              onChange={(event) =>
                setAnswerMode(event.target.value as MatterFileQAAnswerMode)
              }
              data-testid="matter-file-qa-mode"
            >
              {MATTER_FILE_QA_MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {mode.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="matter-file-qa-language">Analysis language</Label>
            <select
              id="matter-file-qa-language"
              className={`${selectClassName()} mt-1.5`}
              value={analysisLanguage}
              onChange={(event) =>
                setAnalysisLanguage(event.target.value as MatterFileQAAnalysisLanguage)
              }
              data-testid="matter-file-qa-language"
            >
              {MATTER_FILE_QA_LANGUAGES.map((language) => (
                <option key={language.value} value={language.value}>
                  {language.label}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="submit"
            size="md"
            disabled={!canSubmit || isQaPending}
            data-testid="matter-file-qa-submit"
          >
            {isQaPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Send className="h-4 w-4" aria-hidden />
            )}
            Ask
          </Button>
        </form>

        {!canAsk ? (
          <div
            className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-mute)]"
            data-testid="matter-file-qa-disabled"
          >
            AI generation access is required to ask the case file.
          </div>
        ) : null}

        <div className="mt-4" aria-live="polite">
          {qaJob.isActive || qaJob.lastError ? (
            <AsyncJobStatusBanner
              actionLabel="Case file Q&A"
              job={qaJob.job}
              isActive={qaJob.isActive}
              isCancelling={qaJob.isCancelling}
              elapsedSeconds={qaJob.elapsedSeconds}
              pollErrorCount={qaJob.pollErrorCount}
              error={qaJob.lastError}
              onCancel={() => void qaJob.cancel()}
              onRetry={triggerAsk}
              onDismiss={qaJob.clearError}
              progressTestId="matter-file-qa-loading"
              errorTestId="matter-file-qa-error"
            />
          ) : qaMutation.isPending ? (
            <div
              className="flex items-center gap-2 rounded-md border border-[var(--color-line)] px-3 py-3 text-sm text-[var(--color-mute)]"
              data-testid="matter-file-qa-loading"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Reading indexed matter chunks...
            </div>
          ) : qaMutation.isError ? (
            <div
              className="flex items-start gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-3 text-sm text-[var(--color-mute)]"
              data-testid="matter-file-qa-error"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 text-[var(--color-warning-500)]" aria-hidden />
              <span>{apiErrorMessage(qaMutation.error, "Could not ask the case file.")}</span>
            </div>
          ) : result ? (
            <div
              className="rounded-md border border-[var(--color-line)]"
              data-testid={`matter-file-qa-result-${result.status}`}
            >
              <div className="flex flex-col gap-2 border-b border-[var(--color-line)] px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                  <MessageSquareText className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                  {matterFileQAStatusLabel(result.status)}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={matterFileQATone(result.status)}>
                    {matterFileQAStatusLabel(result.status)}
                  </Badge>
                  <Badge tone="neutral">{compactLabel(result.confidence)}</Badge>
                  {resultAnalysisLanguage !== "en" ? (
                    <Badge tone="neutral">
                      {matterFileLanguageLabel(resultAnalysisLanguage)}
                    </Badge>
                  ) : null}
                  {result.model_run_id ? <Badge tone="neutral">Model run recorded</Badge> : null}
                  {result.history_entry_id ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={exportMutation.isPending}
                      onClick={() => exportMutation.mutate(result.history_entry_id ?? "")}
                      data-testid="matter-file-qa-export-current"
                    >
                      {exportMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Save className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Export note
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="px-3 py-3">
                <p className="text-sm text-[var(--color-mute)]">
                  {matterFileQAStateCopy(result.status)}
                </p>
                {answerText ? (
                  <div className="mt-3 w-full" data-testid="matter-file-qa-answer">
                    {resultAnalysisLanguage !== "en" ? (
                      <div className="mb-1 text-xs font-medium text-[var(--color-mute)]">
                        English authoritative answer
                      </div>
                    ) : null}
                    <p className="w-full whitespace-pre-wrap break-words text-sm leading-6 text-[var(--color-ink)]">
                      {answerText}
                    </p>
                  </div>
                ) : result.status === "answered" || result.status === "partial_answer" ? (
                  <p className="mt-3 text-sm text-[var(--color-mute)]">
                    The answer was withheld because it did not meet Matter File Q&A display rules.
                  </p>
                ) : null}

                {localLanguageText ? (
                  <div
                    className="mt-3 w-full rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] px-3 py-2"
                    data-testid="matter-file-qa-local-language-analysis"
                  >
                    <div className="text-xs font-medium text-[var(--color-mute)]">
                      {matterFileLanguageLabel(resultAnalysisLanguage)} translation aid
                    </div>
                    <p className="mt-1 w-full whitespace-pre-wrap break-words text-sm leading-6 text-[var(--color-ink)]">
                      {localLanguageText}
                    </p>
                  </div>
                ) : result.translation_warning ? (
                  <div
                    className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-mute)]"
                    data-testid="matter-file-qa-translation-warning"
                  >
                    {result.translation_warning}
                  </div>
                ) : null}

                {visibleLimitations.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {visibleLimitations.map((limitation) => (
                      <Badge key={limitation} tone="neutral">
                        {limitation}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                {structuredItems.length > 0 ? (
                  <div
                    className="mt-4 grid gap-2"
                    data-testid="matter-file-qa-structured-items"
                  >
                    {structuredItems.map((item, index) => (
                      <article
                        key={`${item.item_type}-${item.label}-${index}`}
                        className="rounded-md border border-[var(--color-line-2)] px-3 py-2"
                        data-testid={`matter-file-qa-structured-item-${item.item_type}`}
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="text-xs font-medium text-[var(--color-mute)]">
                              {compactLabel(item.item_type)}
                            </div>
                            <div className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
                              {item.label}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge tone="neutral">{compactLabel(item.confidence)}</Badge>
                            <Badge tone="neutral">
                              {compactLabel(item.evidence_status)}
                            </Badge>
                          </div>
                        </div>
                        <p className="mt-2 text-sm leading-6 text-[var(--color-ink)]">
                          {item.value}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {item.source_ids.map((sourceId) => (
                            <Badge key={sourceId} tone="neutral">
                              Source {sourceId.replace(/^src_/, "")}
                            </Badge>
                          ))}
                        </div>
                      </article>
                    ))}
                  </div>
                ) : null}

                {result.sources.length > 0 ? (
                  <div className="mt-4 grid gap-2" data-testid="matter-file-qa-sources">
                    {result.sources.map((source) => {
                      const isKnownAttachment = knownAttachmentIds.has(source.attachment_id);

                      return (
                        <article
                          key={`${source.source_id}-${source.chunk_id}`}
                          className="rounded-md border border-[var(--color-line-2)] px-3 py-2"
                        >
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            {isKnownAttachment ? (
                              <Link
                                href={matterFileSourceHref(matterId, source.attachment_id)}
                                className="text-sm font-medium text-[var(--color-ink)] hover:underline"
                                data-testid={`matter-file-qa-source-${source.source_id}`}
                              >
                                {source.attachment_name}
                              </Link>
                            ) : (
                              <span
                                className="text-sm font-medium text-[var(--color-ink)]"
                                data-testid={`matter-file-qa-source-${source.source_id}`}
                              >
                                {source.attachment_name}
                              </span>
                            )}
                            <div className="flex flex-wrap gap-1.5">
                              <SourceAction
                                action={source.source_action}
                                compact
                                originSurface="uploaded_case_analysis"
                              />
                              {source.page_number ? (
                                <Badge tone="neutral">Page {source.page_number}</Badge>
                              ) : null}
                              {!isKnownAttachment ? (
                                <Badge tone="neutral">Source link unavailable</Badge>
                              ) : null}
                            </div>
                          </div>
                          <p className="mt-2 text-xs leading-5 text-[var(--color-mute)]">
                            {source.snippet}
                          </p>
                        </article>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div
              className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-3 text-sm text-[var(--color-mute)]"
              data-testid="matter-file-qa-empty"
            >
              Ask a question about uploaded matter documents.
            </div>
          )}
        </div>

        <div
          className="mt-4 border-t border-[var(--color-line)] pt-4"
          data-testid="matter-file-qa-history"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Recent Q&A
              </h3>
              <p className="mt-0.5 text-xs text-[var(--color-mute)]">
                Saved answers use bounded snippets from uploaded matter documents.
              </p>
            </div>
            {historyQuery.isFetching ? (
              <span
                className="inline-flex items-center gap-1.5 text-xs text-[var(--color-mute)]"
                data-testid="matter-file-qa-history-loading"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Loading history
              </span>
            ) : null}
          </div>

          {historyQuery.isError ? (
            <div
              className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-mute)]"
              data-testid="matter-file-qa-history-error"
            >
              {apiErrorMessage(historyQuery.error, "Could not load Matter File Q&A history.")}
            </div>
          ) : historyEntries.length > 0 ? (
            <div className="mt-3 grid gap-2">
              {historyEntries.map((entry) => {
                const safeAnswer = safeMatterFileText(entry.answer);

                return (
                  <article
                    key={entry.id}
                    className="rounded-md border border-[var(--color-line-2)] px-3 py-2"
                    data-testid="matter-file-qa-history-entry"
                  >
                    <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={matterFileQATone(entry.answer_status)}>
                            {matterFileQAStatusLabel(entry.answer_status)}
                          </Badge>
                          <Badge tone="neutral">{compactLabel(entry.answer_mode)}</Badge>
                          <Badge tone="neutral">{compactDateTime(entry.created_at)}</Badge>
                          {entry.exported_note_id ? (
                            <Badge tone="neutral">Exported</Badge>
                          ) : null}
                        </div>
                        <p className="mt-2 text-sm font-medium text-[var(--color-ink)]">
                          {entry.question}
                        </p>
                        {safeAnswer ? (
                          <p className="mt-1 line-clamp-2 text-sm leading-5 text-[var(--color-mute)]">
                            {safeAnswer}
                          </p>
                        ) : (
                          <p className="mt-1 text-sm text-[var(--color-mute)]">
                            {matterFileQAStateCopy(entry.answer_status)}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => reopenHistoryEntry(entry)}
                          data-testid={`matter-file-qa-history-reopen-${entry.id}`}
                        >
                          Reopen
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={exportMutation.isPending}
                          onClick={() => exportMutation.mutate(entry.id)}
                          data-testid={`matter-file-qa-history-export-${entry.id}`}
                        >
                          {exportMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                          ) : (
                            <Save className="h-3.5 w-3.5" aria-hidden />
                          )}
                          Export note
                        </Button>
                      </div>
                    </div>

                    {entry.sources.length > 0 ? (
                      <CappedList
                        items={entry.sources}
                        cap={3}
                        noun="sources"
                        testId={`matter-file-qa-history-sources-cap-${entry.id}`}
                        className="mt-1"
                      >
                        {(visibleSources) => (
                      <div className="mt-3 grid gap-1.5">
                        {visibleSources.map((source) => {
                          const isKnownAttachment = knownAttachmentIds.has(
                            source.attachment_id,
                          );

                          return (
                            <div
                              key={`${entry.id}-${source.source_id}-${source.chunk_id}`}
                              className="rounded-md bg-[var(--color-bg-2)] px-2 py-1.5"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                {isKnownAttachment ? (
                                  <Link
                                    href={matterFileSourceHref(
                                      matterId,
                                      source.attachment_id,
                                    )}
                                    className="font-medium text-[var(--color-ink)] hover:underline"
                                    data-testid={`matter-file-qa-history-source-${source.source_id}`}
                                  >
                                    {source.attachment_name}
                                  </Link>
                                ) : (
                                  <span
                                    className="font-medium text-[var(--color-ink)]"
                                    data-testid={`matter-file-qa-history-source-${source.source_id}`}
                                  >
                                    {source.attachment_name}
                                  </span>
                                )}
                                <SourceAction
                                  action={source.source_action}
                                  compact
                                  originSurface="uploaded_case_analysis"
                                />
                                {source.page_number ? (
                                  <Badge tone="neutral">Page {source.page_number}</Badge>
                                ) : null}
                                {!isKnownAttachment ? (
                                  <Badge tone="neutral">Source link unavailable</Badge>
                                ) : null}
                              </div>
                              <p className="mt-1 text-xs leading-5 text-[var(--color-mute)]">
                                {source.snippet}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                        )}
                      </CappedList>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <div
              className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-mute)]"
              data-testid="matter-file-qa-history-empty"
            >
              No saved Matter File Q&A yet.
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function AffidavitIntelligenceSection({
  matterId,
  attachments,
  data,
  isLoading,
  error,
  canAnalyze,
  analysisPendingId,
  isAnalyzePending,
  onAnalyze,
  onRetry,
}: {
  matterId: string;
  attachments: WorkspaceAttachment[];
  data?: AffidavitIntelligenceResponse;
  isLoading: boolean;
  error: Error | null;
  canAnalyze: boolean;
  analysisPendingId: string | null;
  isAnalyzePending: boolean;
  onAnalyze: (attachmentId: string) => void;
  onRetry: () => void;
}) {
  const affidavitAttachments = attachments.filter((attachment) =>
    AFFIDAVIT_DOCUMENT_TYPES.has(attachment.document_type ?? ""),
  );
  const latestRun = data?.latest_run ?? null;
  const selectedAttachment = latestRun
    ? attachments.find((attachment) => attachment.id === latestRun.attachment_id)
    : affidavitAttachments[0] ?? null;
  const statements = latestRun?.statements ?? [];
  const questions = latestRun?.questions ?? [];
  const gaps = statements.filter((statement) =>
    ["evidence_gap", "contradiction"].includes(statement.statement_type),
  );
  const questionsByCategory = questions.reduce<Record<string, AffidavitQuestion[]>>(
    (groups, question) => {
      groups[question.category] = [...(groups[question.category] ?? []), question];
      return groups;
    },
    {},
  );

  return (
    <Card
      id="matter-documents-affidavit"
      tabIndex={-1}
      className="scroll-mt-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:rounded-[var(--radius-md)]"
      data-testid="affidavit-intelligence-section"
    >
      <CardContent className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">Affidavit intelligence</Badge>
              {latestRun ? (
                <Badge tone={latestRun.status === "completed" ? "neutral" : "warning"}>
                  {compactLabel(latestRun.status)}
                </Badge>
              ) : null}
              <Badge tone="neutral">Review required</Badge>
            </div>
            <h2
              id="affidavit-intelligence-title"
              tabIndex={-1}
              className="mt-2 text-base font-semibold text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
            >
              Source-grounded hearing prep
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-[var(--color-mute)]">
              {data?.disclaimer ??
                "Affidavit intelligence is source-backed hearing-preparation decision support. It is not legal advice."}
            </p>
          </div>
          <div className="text-xs text-[var(--color-mute)]">
            {latestRun ? (
              <>
                Generated {dateLabel(latestRun.created_at)} · {statements.length} statements ·{" "}
                {questions.length} questions
              </>
            ) : (
              "No analysis run"
            )}
          </div>
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-[0.85fr_1.15fr]">
          <div className="rounded-md border border-[var(--color-line)]">
            <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3 py-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                <FileText className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                Marked affidavits
              </div>
              <Badge tone="neutral">{affidavitAttachments.length}</Badge>
            </div>
            {affidavitAttachments.length === 0 ? (
              <div
                className="px-3 py-4 text-sm text-[var(--color-mute)]"
                data-testid="affidavit-intelligence-empty"
              >
                Mark a document as chief affidavit, affidavit, or counter affidavit: use
                Edit on the document in the list above and set its document type.
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-line-2)]">
                {affidavitAttachments.map((attachment) => {
                  const isPending =
                    isAnalyzePending && analysisPendingId === attachment.id;
                  return (
                    <div
                      key={attachment.id}
                      className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <Link
                          href={affidavitViewHref(matterId, attachment.id)}
                          className="truncate text-sm font-medium text-[var(--color-ink)] hover:underline"
                          data-testid={`affidavit-source-link-${attachment.id}`}
                        >
                          {attachment.original_filename ?? attachment.filename ?? "Affidavit"}
                        </Link>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <Badge tone="neutral">
                            {labelFor(DOCUMENT_TYPE_OPTIONS, attachment.document_type)}
                          </Badge>
                          <StatusBadge status={attachment.processing_status ?? "unknown"} />
                        </div>
                      </div>
                      {canAnalyze ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isPending}
                          onClick={() => onAnalyze(attachment.id)}
                          data-testid={`affidavit-analyze-${attachment.id}`}
                        >
                          {isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                          ) : (
                            <ClipboardList className="h-4 w-4" aria-hidden />
                          )}
                          Analyze
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-md border border-[var(--color-line)]">
            <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3 py-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                <ClipboardList className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                Latest analysis
              </div>
              {selectedAttachment ? (
                <Button
                  variant="ghost"
                  size="sm"
                  href={affidavitViewHref(matterId, selectedAttachment.id)}
                >
                  <Eye className="h-4 w-4" aria-hidden />
                  Source
                </Button>
              ) : null}
            </div>

            {isLoading ? (
              <div
                className="flex items-center gap-2 px-3 py-4 text-sm text-[var(--color-mute)]"
                data-testid="affidavit-intelligence-loading"
              >
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading affidavit intelligence...
              </div>
            ) : error ? (
              <div
                className="flex items-start justify-between gap-3 px-3 py-4"
                data-testid="affidavit-intelligence-error"
              >
                <div className="flex gap-2 text-sm text-[var(--color-mute)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 text-[var(--color-warning-500)]" aria-hidden />
                  <span>{apiErrorMessage(error, "Could not load affidavit intelligence.")}</span>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                  Retry
                </Button>
              </div>
            ) : latestRun ? (
              <div className="divide-y divide-[var(--color-line-2)]">
                {latestRun.status !== "completed" ? (
                  <div
                    className="px-3 py-3 text-sm text-[var(--color-mute)]"
                    data-testid="affidavit-insufficient-state"
                  >
                    Missing data:{" "}
                    {latestRun.missing_data.length > 0
                      ? latestRun.missing_data.join(", ")
                      : "detectable affidavit statements"}
                  </div>
                ) : null}
                <AffidavitStatementsList statements={statements} />
                <AffidavitGapList gaps={gaps} />
                <AffidavitQuestionGroups groups={questionsByCategory} />
              </div>
            ) : (
              <div className="px-3 py-4 text-sm text-[var(--color-mute)]">
                No affidavit analysis has been generated for this matter.
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function AffidavitStatementsList({
  statements,
}: {
  statements: AffidavitStatement[];
}) {
  if (statements.length === 0) {
    return (
      <div className="px-3 py-3 text-sm text-[var(--color-mute)]">
        No extracted statements are available.
      </div>
    );
  }
  return (
    <section className="px-3 py-3" data-testid="affidavit-statements">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
        <ClipboardList className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
        Extracted statements
      </div>
      <CappedList items={statements} cap={6} noun="statements" testId="affidavit-statements-cap" className="mt-2">
        {(visibleStatements) => (
      <div className="grid gap-2">
        {visibleStatements.map((statement) => (
          <div
            key={statement.id}
            className="rounded-md border border-[var(--color-line-2)] px-3 py-2"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral">{compactLabel(statement.statement_type)}</Badge>
              <Badge tone={statement.confidence_label === "low" ? "warning" : "neutral"}>
                {compactLabel(statement.confidence_label)}
              </Badge>
              {statement.review_status === "review_required" ? (
                <Badge tone="warning">Review required</Badge>
              ) : null}
            </div>
            <p className="mt-2 text-sm text-[var(--color-ink)]">
              {statement.statement_text}
            </p>
            <blockquote className="mt-2 border-l border-[var(--color-line)] pl-3 text-xs text-[var(--color-mute)]">
              {statement.source_quote}
            </blockquote>
          </div>
        ))}
      </div>
        )}
      </CappedList>
    </section>
  );
}

function AffidavitGapList({ gaps }: { gaps: AffidavitStatement[] }) {
  if (gaps.length === 0) return null;
  return (
    <section className="px-3 py-3" data-testid="affidavit-gaps">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
        <AlertTriangle className="h-4 w-4 text-[var(--color-warning-500)]" aria-hidden />
        Evidence gaps and contradictions
      </div>
      <CappedList items={gaps} cap={4} noun="gaps" testId="affidavit-gaps-cap" className="mt-2">
        {(visibleGaps) => (
      <div className="grid gap-2">
        {visibleGaps.map((gap) => (
          <div
            key={gap.id}
            className="rounded-md border border-[var(--color-line-2)] px-3 py-2 text-sm"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="warning">{compactLabel(gap.statement_type)}</Badge>
              <Badge tone="warning">Review required</Badge>
            </div>
            <p className="mt-2 text-[var(--color-ink)]">{gap.statement_text}</p>
            <p className="mt-1 text-xs text-[var(--color-mute)]">{gap.source_quote}</p>
          </div>
        ))}
      </div>
        )}
      </CappedList>
    </section>
  );
}

function AffidavitQuestionGroups({
  groups,
}: {
  groups: Record<string, AffidavitQuestion[]>;
}) {
  const entries = Object.entries(groups);
  if (entries.length === 0) {
    return (
      <div className="px-3 py-3 text-sm text-[var(--color-mute)]">
        No cross-examination questions are available.
      </div>
    );
  }
  return (
    <section className="px-3 py-3" data-testid="affidavit-question-bank">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
        <HelpCircle className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
        Cross-examination question bank
      </div>
      <div className="grid gap-3">
        {entries.map(([category, questions]) => (
          <div key={category}>
            <div className="mb-1 text-xs font-semibold text-[var(--color-mute)]">
              {compactLabel(category)}
            </div>
            <div className="grid gap-2">
              {questions.map((question) => (
                <article
                  key={question.id}
                  className="rounded-md border border-[var(--color-line-2)] px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={question.confidence_label === "low" ? "warning" : "neutral"}>
                      {compactLabel(question.confidence_label)}
                    </Badge>
                    {question.review_required ? (
                      <Badge tone="warning">Review required</Badge>
                    ) : null}
                  </div>
                  <p className="mt-2 text-sm font-medium text-[var(--color-ink)]">
                    {question.question_text}
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-mute)]">{question.reason}</p>
                  <blockquote className="mt-2 border-l border-[var(--color-line)] pl-3 text-xs text-[var(--color-mute)]">
                    {question.source_quote}
                  </blockquote>
                </article>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
