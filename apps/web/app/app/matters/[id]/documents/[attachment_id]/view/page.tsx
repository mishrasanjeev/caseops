"use client";

// Sprint Q11 — inline PDF viewer route for a matter attachment.
// Sprint Q10 — annotations overlay pulled from
// `/api/matters/{id}/attachments/{aid}/annotations`.
//
// URL: /app/matters/{id}/documents/{attachment_id}/view
//
// Loads the PDFViewer component dynamically so react-pdf + pdfjs
// only ship to browsers that actually open a document — keeping
// every other cockpit route lean.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { DeleteDocumentDialog } from "@/components/document/DeleteDocumentDialog";
import type { PDFAnnotation } from "@/components/document/PDFViewer";
import { Button } from "@/components/ui/Button";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  type MatterAttachmentAnnotationRecord,
  fetchMatterAttachmentBlob,
  fetchMatterAttachmentPreview,
  listMatterAttachmentAnnotations,
  matterAttachmentDownloadUrl,
} from "@/lib/api/endpoints";
import type { WorkspaceAttachment } from "@/lib/api/workspace-types";
import { useCapability } from "@/lib/capabilities";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";

const PDFViewer = dynamic(
  () => import("@/components/document/PDFViewer").then((m) => m.PDFViewer),
  { ssr: false, loading: () => <p className="p-6 text-sm">Loading viewer…</p> },
);
const DocxViewer = dynamic(
  () => import("@/components/document/DocxViewer").then((m) => m.DocxViewer),
  { ssr: false, loading: () => <p className="p-6 text-sm">Loading viewer…</p> },
);

function recordToAnnotation(r: MatterAttachmentAnnotationRecord): PDFAnnotation {
  const bbox =
    Array.isArray(r.bbox) && r.bbox.length === 4
      ? ([r.bbox[0], r.bbox[1], r.bbox[2], r.bbox[3]] as [number, number, number, number])
      : null;
  return {
    id: r.id,
    kind: r.kind,
    page: r.page,
    bbox,
    body: r.body ?? null,
    color: r.color ?? null,
  };
}

export default function AttachmentViewerPage(): React.JSX.Element {
  const router = useRouter();
  const queryClient = useQueryClient();
  const canDelete = useCapability("documents:delete");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const params = useParams<{ id: string; attachment_id: string }>();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const matterId = params?.id ?? "";
  const attachmentId = params?.attachment_id ?? "";

  const url = useMemo(() => {
    if (!matterId || !attachmentId) return "";
    return matterAttachmentDownloadUrl({ matterId, attachmentId });
  }, [matterId, attachmentId]);
  const inlineUrl = useMemo(() => {
    if (!matterId || !attachmentId) return "";
    return matterAttachmentDownloadUrl({ matterId, attachmentId, inline: true });
  }, [matterId, attachmentId]);

  const annotationsQuery = useQuery({
    queryKey: ["matter-attachment-annotations", matterId, attachmentId],
    queryFn: () =>
      listMatterAttachmentAnnotations({ matterId, attachmentId }),
    enabled: Boolean(matterId && attachmentId),
  });

  const annotations = useMemo(
    () => (annotationsQuery.data ?? []).map(recordToAnnotation),
    [annotationsQuery.data],
  );
  const workspaceQuery = useMatterWorkspace(matterId);
  const attachment: WorkspaceAttachment | undefined = useMemo(
    () =>
      workspaceQuery.data?.attachments.find((item) => item.id === attachmentId),
    [attachmentId, workspaceQuery.data?.attachments],
  );
  const filename =
    attachment?.original_filename ?? attachment?.filename ?? `attachment-${attachmentId}`;
  const contentType = (attachment?.content_type ?? attachment?.mime_type ?? "").toLowerCase();
  const lowerName = filename.toLowerCase();
  const isPdf = contentType.includes("pdf") || lowerName.endsWith(".pdf");
  const isImage =
    contentType.startsWith("image/") ||
    lowerName.endsWith(".png") ||
    lowerName.endsWith(".jpg") ||
    lowerName.endsWith(".jpeg");
  const imageQuery = useQuery({
    queryKey: ["matter-attachment-image", matterId, attachmentId],
    queryFn: ({ signal }) =>
      fetchMatterAttachmentBlob({ matterId, attachmentId, inline: true, signal }),
    enabled: Boolean(matterId && attachmentId && isImage),
  });
  useEffect(() => {
    if (!imageQuery.data) {
      setImageUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(imageQuery.data);
    setImageUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [imageQuery.data]);
  const isWord = lowerName.endsWith(".docx");
  const previewQuery = useQuery({
    queryKey: ["matter-attachment-preview", matterId, attachmentId],
    queryFn: () => fetchMatterAttachmentPreview({ matterId, attachmentId }),
    enabled: Boolean(matterId && attachmentId && isWord),
  });
  const docxQuery = useQuery({
    queryKey: ["matter-attachment-docx", matterId, attachmentId],
    queryFn: ({ signal }) => fetchMatterAttachmentBlob({ matterId, attachmentId, signal }),
    enabled: Boolean(matterId && attachmentId && isWord && previewQuery.isSuccess),
  });

  useEffect(() => {
    if (!matterId || !attachmentId) {
      router.replace("/app/matters");
    }
  }, [matterId, attachmentId, router]);

  return (
    <main className="flex h-[calc(100vh-64px)] w-full flex-col gap-3 px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Document viewer</h1>
        <div className="flex flex-wrap items-center gap-2">
          {canDelete &&
          attachment &&
          !["closed", "disposed"].includes(
            (workspaceQuery.data?.matter.status ?? "").toLowerCase(),
          ) ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDeleteOpen(true)}
              aria-label={`Delete ${filename}`}
              className="text-[var(--color-danger-text)]"
              data-testid="document-viewer-delete"
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Delete
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push(`/app/matters/${matterId}/documents`)}
          >
            ← Back to documents
          </Button>
        </div>
      </div>
      <DeleteDocumentDialog
        matterId={matterId}
        document={deleteOpen && attachment ? { id: attachment.id, name: filename } : null}
        onClose={() => setDeleteOpen(false)}
        onDeleted={async (result) => {
          setDeleteOpen(false);
          toast.success(`Deleted ${result.filename}. It is retained for audit.`);
          await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] });
          router.push(`/app/matters/${matterId}/documents`);
        }}
      />
      {workspaceQuery.isPending ? (
        <div className="flex flex-1 items-center justify-center" role="status">
          Loading document…
        </div>
      ) : workspaceQuery.isError ? (
        <QueryErrorState
          title="Could not load document"
          error={workspaceQuery.error}
          onRetry={workspaceQuery.refetch}
        />
      ) : !attachment ? (
        <div className="flex flex-1 items-center justify-center text-sm text-[var(--color-ink-2)]" role="alert">
          This document is unavailable. It may have been deleted from this matter.
        </div>
      ) : url && isPdf ? (
        <PDFViewer
          url={inlineUrl}
          filename={filename}
          className="flex-1"
          annotations={annotations}
        />
      ) : url && isImage ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4">
          {imageUrl ? (
            <img src={imageUrl} alt={filename} className="max-h-full max-w-full object-contain" />
          ) : imageQuery.isError ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-[var(--color-danger)]">
                This image could not be previewed. Download the authenticated file to continue.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void (async () => {
                    try {
                      const { apiDownloadRequest } = await import("@/lib/api/client");
                      const { safeDownloadName, saveBlob } = await import("@/lib/download");
                      const { blob } = await apiDownloadRequest(url);
                      saveBlob(blob, safeDownloadName(filename, "document"));
                    } catch {
                      window.open(url, "_blank", "noopener,noreferrer");
                    }
                  })();
                }}
              >
                Download
              </Button>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-ink-2)]">Loading image…</p>
          )}
        </div>
      ) : url && isWord ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {previewQuery.isError || docxQuery.isError ? (
            <div className="flex min-h-0 flex-1 items-center justify-center rounded-md border border-[var(--color-line)] bg-white p-4 text-center text-sm text-[var(--color-danger)]">
              This DOCX could not be rendered safely. Download the original file to continue.
            </div>
          ) : docxQuery.data ? (
            <DocxViewer key={attachmentId} blob={docxQuery.data} filename={filename} />
          ) : (
            <div className="flex min-h-0 flex-1 items-center justify-center rounded-md border border-[var(--color-line)] bg-white p-4 text-sm" role="status">
              Preparing document…
            </div>
          )}
          <Button type="button" variant="outline" href={url}>
            Download
          </Button>
        </div>
      ) : url ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] text-center">
          <p className="text-sm text-[var(--color-ink-2)]">
            This file type cannot be previewed inline.
          </p>
          <Button type="button" href={url}>
            Download
          </Button>
        </div>
      ) : null}
    </main>
  );
}
