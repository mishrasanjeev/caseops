"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileWarning,
  HardDrive,
  Loader2,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  MatterName,
  MatterPicker,
  OPERATIONAL_MATTER_STATUSES,
} from "@/components/app/MatterPicker";
import { OAuthCallbackNotice } from "@/components/app/OAuthCallbackNotice";
import { DocxViewer } from "@/components/document/DocxViewer";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchDriveCandidates,
  fetchGoogleDriveStatus,
  reviewDriveCandidate,
  startGoogleDriveConnection,
  syncGoogleDriveCandidates,
} from "@/lib/api/endpoints";
import {
  fetchDriveCandidateContent,
  fetchDriveCandidatePreview,
  type DriveCandidatePreviewResponse,
} from "@/lib/api/mailbox-drive-preview";
import type { DriveCandidateRecord, Matter } from "@/lib/api/schemas";
import { formatLegalDateTime } from "@/lib/dates";
import {
  fileNameFromDisposition,
  nameWithExtension,
  saveBlob,
} from "@/lib/download";
import { externalHref } from "@/lib/safe-href";

const PDFViewer = dynamic(
  () => import("@/components/document/PDFViewer").then((mod) => mod.PDFViewer),
  { ssr: false },
);

// The review validator (services/drive_sync.py) links or imports only into a
// Matter the reviewer can open and that can still take operational work.
function matterBlockedReason(matter: Matter): string | null {
  return OPERATIONAL_MATTER_STATUSES.has(matter.status)
    ? null
    : "closed Matters cannot take new documents";
}

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "new", label: "New" },
  { value: "linked_metadata", label: "Linked" },
  { value: "content_import_requested", label: "Import requested" },
  { value: "content_imported", label: "Imported" },
  { value: "failed", label: "Failed" },
  { value: "ignored", label: "Ignored" },
];

function tone(status: string): "success" | "warning" | "neutral" | "brand" {
  if (status === "content_imported" || status === "linked_metadata") return "success";
  if (status === "failed" || status === "content_import_requested") return "warning";
  if (status === "ignored") return "neutral";
  return "brand";
}

function size(value: number | null | undefined) {
  if (!value) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function CandidateRow({
  row,
  matterId,
  busy,
  onAction,
  onView,
}: {
  row: DriveCandidateRecord;
  matterId: string;
  busy: boolean;
  onAction: (action: "link_metadata" | "import_file" | "ignore" | "retry") => void;
  onView: () => void;
}) {
  const hasTarget = Boolean(matterId || row.linked_matter_id || row.suggested_matter_id);
  return (
    <div
      className="grid gap-3 border-b border-[var(--color-line)] px-4 py-3 last:border-b-0 lg:grid-cols-[1.5fr_1fr_auto]"
      data-testid={`drive-row-${row.id}`}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-[var(--color-ink)]">
            {row.name}
          </span>
          <Badge tone={tone(row.status)}>{row.status.replaceAll("_", " ")}</Badge>
          <Badge tone="neutral">{row.provider.replaceAll("_", " ")}</Badge>
        </div>
        <div className="mt-1 text-xs text-[var(--color-mute)]">
          {row.mime_type ?? "file"} · {size(row.size_bytes)}
          {row.modified_time ? ` · ${formatLegalDateTime(row.modified_time)}` : ""}
        </div>
        {row.folder_path ? (
          <div className="mt-1 truncate text-xs text-[var(--color-mute)]">
            {row.folder_path}
          </div>
        ) : null}
      </div>
      <div className="min-w-0 text-xs text-[var(--color-mute)]">
        {/* The list is filtered on the linked Matter, or the suggestion when
            nothing is linked, so only that Matter is resolved here. */}
        {row.linked_matter_id ? (
          <div>
            Linked: <MatterName matterId={row.linked_matter_id} />
          </div>
        ) : (
          <div>
            Suggested: <MatterName matterId={row.suggested_matter_id} fallback="none" />
          </div>
        )}
        {hasTarget ? null : (
          <div className="mt-1">
            Choose a Matter for Link and Import above to link or import this file.
          </div>
        )}
        {row.last_error_redacted ? (
          <div className="mt-1 text-amber-800">{row.last_error_redacted}</div>
        ) : null}
      </div>
      <div className="flex flex-col items-start gap-1.5 lg:items-end">
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !hasTarget}
            onClick={() => onAction("link_metadata")}
          >
            Link
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !hasTarget}
            onClick={() => onAction("import_file")}
          >
            Import
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onAction(row.status === "failed" ? "retry" : "ignore")}
          >
            {row.status === "failed" ? "Retry" : "Ignore"}
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-full lg:w-auto"
          data-testid={`drive-view-${row.id}`}
          onClick={onView}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden />
          View
        </Button>
      </div>
    </div>
  );
}

type LoadedDriveContent = {
  candidateId: string;
  blob: Blob;
  contentType: string;
  fileName: string;
  textContent: string | null;
};

function DrivePreviewDialog({
  candidate,
  onClose,
}: {
  candidate: DriveCandidateRecord | null;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<LoadedDriveContent | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageZoom, setImageZoom] = useState(1);

  const previewQuery = useQuery({
    queryKey: ["drive-candidate-preview", candidate?.id],
    queryFn: () => fetchDriveCandidatePreview(candidate!.id),
    enabled: Boolean(candidate),
  });

  const meta: DriveCandidatePreviewResponse | undefined = previewQuery.data;

  useEffect(() => {
    setLoaded(null);
    setContentError(null);
    setImageZoom(1);
    if (!candidate || !meta || !meta.preview_supported || !meta.content_available) {
      setContentLoading(false);
      return;
    }
    const controller = new AbortController();
    setContentLoading(true);
    void fetchDriveCandidateContent(candidate.id, controller.signal)
      .then(async ({ blob, headers, contentType }) => {
        if (controller.signal.aborted) return;
        const fallback = nameWithExtension(meta.name, contentType, "drive-file.bin");
        const fileName = fileNameFromDisposition(
          headers.get("content-disposition"),
          fallback,
        );
        const textContent = meta.preview_kind === "text" ? await blob.text() : null;
        if (controller.signal.aborted) return;
        setLoaded({
          candidateId: candidate.id,
          blob,
          contentType,
          fileName,
          textContent,
        });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setContentError(apiErrorMessage(caught, "Could not load file content for preview."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setContentLoading(false);
      });
    return () => controller.abort();
  }, [candidate, meta]);

  useEffect(() => {
    if (!loaded || meta?.preview_kind !== "image") {
      setImageUrl(null);
      return;
    }
    const nextUrl = URL.createObjectURL(loaded.blob);
    setImageUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [loaded, meta?.preview_kind]);

  const activeContent = loaded && candidate && loaded.candidateId === candidate.id ? loaded : null;
  const safeExternalUrl = externalHref(meta?.web_url ?? candidate?.web_url);

  const handleDownload = async () => {
    if (!candidate) return;
    setDownloading(true);
    try {
      const { blob, headers, contentType } = await fetchDriveCandidateContent(candidate.id);
      const fallback = nameWithExtension(
        meta?.name ?? candidate.name,
        contentType || meta?.mime_type || candidate.mime_type,
        "drive-file.bin",
      );
      const fileName = fileNameFromDisposition(headers.get("content-disposition"), fallback);
      saveBlob(blob, fileName);
      toast.success(`Downloaded ${fileName}`);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not download file."));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Dialog
      open={Boolean(candidate)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[92vh] flex-col gap-4 overflow-y-auto sm:max-w-5xl"
        data-testid="drive-preview-dialog"
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-6">
            {meta?.name ?? candidate?.name ?? "File preview"}
          </DialogTitle>
          <DialogDescription>
            Read-only document preview. Viewing does not link, import, or modify this file.
          </DialogDescription>
        </DialogHeader>

        {previewQuery.isPending ? (
          <div
            className="flex items-center gap-2 py-8 text-sm text-[var(--color-mute)]"
            role="status"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading file details…
          </div>
        ) : previewQuery.isError ? (
          <QueryErrorState
            title="Could not load Drive file details"
            error={previewQuery.error}
            onRetry={previewQuery.refetch}
          />
        ) : meta ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3 text-xs">
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[var(--color-ink-2)]">
                <span data-testid="drive-preview-type">
                  <strong>Type:</strong> {meta.mime_type || "Unknown"}
                </span>
                <span data-testid="drive-preview-size">
                  <strong>Size:</strong> {size(meta.size_bytes)}
                </span>
                <span data-testid="drive-preview-modified">
                  <strong>Modified:</strong>{" "}
                  {meta.modified_time ? formatLegalDateTime(meta.modified_time) : "—"}
                </span>
                {meta.owner_display ? (
                  <span data-testid="drive-preview-owner">
                    <strong>Owner:</strong> {meta.owner_display}
                  </span>
                ) : null}
                {meta.folder_path ? (
                  <span>
                    <strong>Folder:</strong> {meta.folder_path}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {safeExternalUrl ? (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-bg)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    Open in Drive
                  </a>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  disabled={!meta.content_available || downloading}
                  data-testid="drive-preview-download"
                  onClick={() => void handleDownload()}
                >
                  {downloading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Download className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Download
                </Button>
              </div>
            </div>

            {!meta.content_available ? (
              <div
                className="flex flex-col items-center justify-center gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-6 py-10 text-center"
                data-testid="drive-preview-unavailable"
              >
                <FileWarning className="h-8 w-8 text-[var(--color-mute)]" aria-hidden />
                <p className="max-w-md text-sm text-[var(--color-ink-2)]">
                  {meta.unavailable_reason ||
                    "File content is currently unavailable for inline preview."}
                </p>
              </div>
            ) : !meta.preview_supported ? (
              <div
                className="flex flex-col items-center justify-center gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-6 py-10 text-center"
                data-testid="drive-preview-unsupported"
              >
                <FileWarning className="h-8 w-8 text-[var(--color-mute)]" aria-hidden />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[var(--color-ink)]">
                    Inline preview is not supported for this file format
                  </p>
                  <p className="max-w-md text-xs text-[var(--color-mute)]">
                    Download the original file to view it in its native application.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={downloading}
                  onClick={() => void handleDownload()}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden />
                  Download original file
                </Button>
              </div>
            ) : contentLoading ? (
              <div
                className="flex items-center justify-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] py-14 text-sm text-[var(--color-mute)]"
                role="status"
              >
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading document preview…
              </div>
            ) : contentError ? (
              <div
                role="alert"
                className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
              >
                {contentError}
              </div>
            ) : activeContent ? (
              meta.preview_kind === "pdf" ? (
                <div className="min-h-[60vh]" data-testid="drive-preview-pdf">
                  <PDFViewer
                    url={`/api/drive/candidates/${encodeURIComponent(meta.id)}/content`}
                    file={activeContent.blob}
                    filename={activeContent.fileName}
                  />
                </div>
              ) : meta.preview_kind === "docx" ? (
                <div className="flex h-[65vh] flex-col" data-testid="drive-preview-docx">
                  <DocxViewer blob={activeContent.blob} filename={activeContent.fileName} />
                </div>
              ) : meta.preview_kind === "image" && imageUrl ? (
                <div
                  className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3"
                  data-testid="drive-preview-image"
                >
                  <div className="flex items-center justify-end gap-1">
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      label="Zoom out"
                      disabled={imageZoom <= 0.5}
                      onClick={() => setImageZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                    >
                      <ZoomOut className="h-4 w-4" aria-hidden />
                    </IconButton>
                    <span className="w-12 text-center text-xs tabular-nums">
                      {Math.round(imageZoom * 100)}%
                    </span>
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      label="Zoom in"
                      disabled={imageZoom >= 2.5}
                      onClick={() => setImageZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                    >
                      <ZoomIn className="h-4 w-4" aria-hidden />
                    </IconButton>
                  </div>
                  <div className="flex max-h-[60vh] items-center justify-center overflow-auto rounded bg-white p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageUrl}
                      alt={meta.name}
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: "top center" }}
                      className="max-h-[55vh] max-w-full object-contain transition-transform"
                    />
                  </div>
                </div>
              ) : meta.preview_kind === "text" ? (
                <pre
                  className="max-h-[60vh] overflow-auto rounded-lg border border-[var(--color-line)] bg-white p-4 font-mono text-xs leading-relaxed text-[var(--color-ink)] whitespace-pre-wrap break-words"
                  data-testid="drive-preview-text"
                >
                  {activeContent.textContent ?? ""}
                </pre>
              ) : null
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export default function DrivePage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [matterId, setMatterId] = useState("");
  const [matterBlocked, setMatterBlocked] = useState<string | null>(null);
  const [viewingCandidate, setViewingCandidate] = useState<DriveCandidateRecord | null>(null);
  const actionMatterId = matterBlocked ? "" : matterId;

  const query = useQuery({
    queryKey: ["drive-candidates", status],
    queryFn: () => fetchDriveCandidates({ status: status || undefined, limit: 75 }),
  });
  const connectionQuery = useQuery({
    queryKey: ["drive", "google", "status"],
    queryFn: fetchGoogleDriveStatus,
  });
  const connected =
    connectionQuery.data?.connections.some((connection) => connection.status === "connected") ??
    false;
  const needsReconnect =
    connectionQuery.data?.connections.some((connection) => connection.status === "error") ?? false;
  const connectMutation = useMutation({
    mutationFn: startGoogleDriveConnection,
    onSuccess: (result) => {
      if (result.auth_url) {
        window.location.assign(result.auth_url);
        return;
      }
      toast.error(result.unavailable_reason ?? "Google Drive connection is unavailable.");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not connect Google Drive.")),
  });
  const rows = query.data?.candidates ?? [];
  const syncMutation = useMutation({
    mutationFn: () => syncGoogleDriveCandidates({ limit: 25 }),
    onSuccess: () => {
      toast.success("Drive metadata synced");
      queryClient.invalidateQueries({ queryKey: ["drive-candidates"] });
      queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
    },
    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
      toast.error(apiErrorMessage(error, "Could not sync Drive metadata."));
    },
  });
  const reviewMutation = useMutation({
    mutationFn: (input: {
      candidateId: string;
      action: "link_metadata" | "import_file" | "ignore" | "retry";
    }) =>
      reviewDriveCandidate({
        candidateId: input.candidateId,
        action: input.action,
        matterId: actionMatterId || null,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["drive-candidates"] }),
    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
      toast.error(apiErrorMessage(error, "Could not review Drive file."));
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <OAuthCallbackNotice area="drive" />
      <PageHeader
        eyebrow="Drive"
        title="Document review queue"
        description="Files from Google Drive, OneDrive and SharePoint waiting to be added to a matter."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={connectMutation.isPending || connectionQuery.isPending}
              onClick={() => connectMutation.mutate()}
            >
              {connected || needsReconnect ? "Reconnect Google Drive" : "Connect Google Drive"}
            </Button>
            <Button
              type="button"
              disabled={syncMutation.isPending || connectionQuery.isPending || !connected}
              onClick={() => syncMutation.mutate()}
            >
              {syncMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden />
              )}
              Sync Google Drive
            </Button>
          </div>
        }
      />

      {needsReconnect ? (
        <p role="status" className="text-sm text-amber-800">
          Google Drive authorization needs to be reconnected. Existing review items are retained.
        </p>
      ) : null}

      <Card>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <div className="min-w-0">
            <Label htmlFor="drive-status">Status</Label>
            <select
              id="drive-status"
              className="mt-1 h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <MatterPicker
              id="drive-matter"
              label="Matter for Link and Import"
              searchLabel="Search Matters for Link and Import"
              value={matterId}
              disabledReason={matterBlockedReason}
              error={matterBlocked ? `This Matter cannot be used: ${matterBlocked}.` : null}
              onChange={(next, matter) => {
                setMatterId(next);
                setMatterBlocked(matter ? matterBlockedReason(matter) : null);
              }}
            />
            <p className="mt-1 text-xs text-[var(--color-mute)]">
              Used for files without a suggested Matter. Files with a suggestion use their
              suggested Matter unless you choose one here.
            </p>
          </div>
        </CardContent>
      </Card>

      {query.isPending ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      ) : query.isError ? (
        <QueryErrorState
          title="Could not load Drive candidates"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={HardDrive} title="No file candidates" description="The queue is empty." />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Files</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {rows.map((row) => (
              <CandidateRow
                key={row.id}
                row={row}
                matterId={actionMatterId}
                busy={reviewMutation.isPending}
                onAction={(action) => reviewMutation.mutate({ candidateId: row.id, action })}
                onView={() => setViewingCandidate(row)}
              />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex items-center gap-3 text-sm text-[var(--color-mute)]">
          <FileCheck2 className="h-4 w-4" aria-hidden />
          Imports use the existing document upload pipeline. Viewing a file opens a read-only
          preview.
        </CardContent>
      </Card>

      <DrivePreviewDialog
        candidate={viewingCandidate}
        onClose={() => setViewingCandidate(null)}
      />
    </div>
  );
}
