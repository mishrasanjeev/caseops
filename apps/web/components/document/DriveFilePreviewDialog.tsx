"use client";

import { Download, ExternalLink, Loader2, Upload } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { apiErrorMessage } from "@/lib/api/config";
import {
  ensureGoogleDriveCandidate,
  fetchDriveCandidateContent,
  fetchDriveCandidatePreview,
  type DriveCandidatePreview,
} from "@/lib/api/matter-drive-actions";
import type { GoogleDriveFileRecord } from "@/lib/api/schemas";
import { formatLegalDate } from "@/lib/dates";
import { nameWithExtension, saveBlob } from "@/lib/download";
import { externalHref } from "@/lib/safe-href";

const PdfPages = dynamic(() => import("@/components/drafting/DraftPdfPages"), {
  ssr: false,
});
const DocxViewer = dynamic(
  () => import("@/components/document/DocxViewer").then((mod) => mod.DocxViewer),
  { ssr: false },
);

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let index = 0;
  let value = bytes;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function DriveFilePreviewDialog({
  file,
  onClose,
  onImport,
  importing,
  imported,
}: {
  file: GoogleDriveFileRecord | null;
  onClose: () => void;
  onImport: (file: GoogleDriveFileRecord) => void;
  importing: boolean;
  imported: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DriveCandidatePreview | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [contentType, setContentType] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob || !contentType?.startsWith("image/")) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob, contentType]);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      setBlob(null);
      setContentType(null);
      setTextPreview(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPreview(null);
    setBlob(null);
    setContentType(null);
    setTextPreview(null);

    void (async () => {
      try {
        const candidate = await ensureGoogleDriveCandidate(file.provider_file_id);
        if (controller.signal.aborted) return;
        if (!candidate) {
          setError(
            "Preview metadata is not synced for this Drive file yet. You can still open it in Google Drive or import it to CaseOps.",
          );
          return;
        }
        const meta = await fetchDriveCandidatePreview(candidate.id);
        if (controller.signal.aborted) return;
        setPreview(meta);
        if (meta.content_available && meta.preview_supported) {
          const content = await fetchDriveCandidateContent(
            candidate.id,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          const mime = (content.contentType || meta.mime_type || "")
            .split(";", 1)[0]
            .trim()
            .toLowerCase();
          setBlob(content.blob);
          setContentType(mime);
          if (mime.startsWith("text/")) {
            const text = await content.blob.text();
            if (!controller.signal.aborted) {
              setTextPreview(text.slice(0, 20000));
            }
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(apiErrorMessage(err, "Could not load Google Drive preview."));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [file]);

  const safeWebUrl = externalHref(preview?.web_url ?? file?.web_url ?? null);

  return (
    <Dialog open={Boolean(file)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-4xl"
        data-testid="matter-google-drive-preview-dialog"
      >
        <DialogHeader>
          <DialogTitle className="break-words">
            {file?.name ?? "Google Drive file"}
          </DialogTitle>
          <DialogDescription>
            {file?.mime_type ?? preview?.mime_type ?? "File"} ·{" "}
            {formatBytes(file?.size_bytes ?? preview?.size_bytes)}
            {file?.modified_time
              ? ` · Modified ${formatLegalDate(file.modified_time)}`
              : ""}
          </DialogDescription>
        </DialogHeader>

        {file ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={importing || imported}
                onClick={() => onImport(file)}
                data-testid="matter-google-drive-preview-import"
              >
                {importing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden />
                )}
                {imported ? "Uploaded to CaseOps" : "Upload to CaseOps"}
              </Button>
              {blob ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    saveBlob(
                      blob,
                      nameWithExtension(file.name, contentType, "drive-file.bin"),
                    )
                  }
                  data-testid="matter-google-drive-preview-download"
                >
                  <Download className="h-4 w-4" aria-hidden />
                  Download
                </Button>
              ) : null}
              {safeWebUrl ? (
                <a
                  href={safeWebUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line)] px-3 text-sm font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)]"
                  data-testid="matter-google-drive-preview-external"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden />
                  Open in Google Drive
                </a>
              ) : null}
              {preview?.owner_display ? (
                <Badge tone="neutral">Owner: {preview.owner_display}</Badge>
              ) : null}
              {preview?.folder_path ? (
                <Badge tone="neutral">Folder: {preview.folder_path}</Badge>
              ) : null}
            </div>

            {loading ? (
              <div
                className="flex items-center gap-2 rounded-md border border-[var(--color-line)] p-4 text-sm text-[var(--color-mute)]"
                data-testid="matter-google-drive-preview-loading"
              >
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading file preview…
              </div>
            ) : error ? (
              <div
                role="alert"
                className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm text-[var(--color-ink-2)]"
              >
                {error}
              </div>
            ) : blob && contentType === "application/pdf" ? (
              <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                <PdfPages file={blob} />
              </div>
            ) : blob &&
              (contentType ===
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
                /\.docx$/i.test(file.name)) ? (
              <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                <DocxViewer blob={blob} filename={file.name} />
              </div>
            ) : imageUrl ? (
              <div className="flex justify-center rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                <img
                  src={imageUrl}
                  alt={file.name}
                  className="max-h-[60vh] w-auto max-w-full rounded"
                />
              </div>
            ) : textPreview !== null ? (
              <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs text-[var(--color-ink)]">
                {textPreview}
              </pre>
            ) : (
              <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm text-[var(--color-mute)]">
                {preview?.unavailable_reason ??
                  "Inline preview is not available for this file format. Use Upload to CaseOps or Open in Google Drive."}
              </div>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
