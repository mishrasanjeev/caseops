"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  Eye,
  FileWarning,
  Inbox,
  Loader2,
  Mail,
  Paperclip,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import dynamic from "next/dynamic";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  MatterName,
  MatterPicker,
  OPERATIONAL_MATTER_STATUSES,
} from "@/components/app/MatterPicker";
import { DocxViewer } from "@/components/document/DocxViewer";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Label } from "@/components/ui/Label";
import { NoticesViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchGmailMailboxStatus,
  fetchMailboxImports,
  importRecentGmailMessages,
  reviewMailboxImport,
  startGmailMailboxConnection,
} from "@/lib/api/endpoints";
import {
  fetchMailboxAttachmentContent,
  fetchMailboxMessagePreview,
  type DrivePreviewKind,
  type MailboxMessagePreviewAttachment,
} from "@/lib/api/mailbox-drive-preview";
import type { MailboxMessageImportRecord, Matter } from "@/lib/api/schemas";
import { formatLegalDateTime } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import { fileNameFromDisposition, nameWithExtension, saveBlob } from "@/lib/download";
import { externalHref, safeExternalHttpsUrl } from "@/lib/safe-href";

const PDFViewer = dynamic(
  () => import("@/components/document/PDFViewer").then((mod) => mod.PDFViewer),
  { ssr: false },
);

// The review validator (services/gmail_sync.py) links only to a Matter the
// reviewer can open and that can still take operational work.
function matterBlockedReason(matter: Matter): string | null {
  return OPERATIONAL_MATTER_STATUSES.has(matter.status)
    ? null
    : "closed Matters cannot take new correspondence";
}

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "new", label: "New" },
  { value: "queued", label: "Queued" },
  { value: "unmatched", label: "Unmatched" },
  { value: "linked_metadata", label: "Linked" },
  { value: "content_import_requested", label: "Import requested" },
  { value: "content_imported", label: "Content imported" },
  { value: "imported", label: "Imported" },
  { value: "duplicate", label: "Duplicate" },
  { value: "failed", label: "Failed" },
  { value: "dead_letter", label: "Stopped after repeated failures" },
  { value: "ignored", label: "Ignored" },
  { value: "resolved", label: "Resolved" },
];

/** The same words the status filter offers, so a row and its filter agree. */
function statusLabel(status: string): string {
  return STATUS_OPTIONS.find((option) => option.value === status)?.label ?? enumLabel(status);
}

function statusTone(status: string): "success" | "warning" | "neutral" | "brand" {
  if (["imported", "linked_metadata", "content_imported"].includes(status)) return "success";
  if (["failed", "dead_letter", "content_import_requested"].includes(status)) return "warning";
  if (["ignored", "duplicate", "resolved"].includes(status)) return "neutral";
  return "brand";
}

function when(value: string | null) {
  if (!value) return "—";
  return formatLegalDateTime(value);
}

function formatBytes(value: number | null | undefined): string {
  if (!value) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveAttachmentPreviewKind(att: MailboxMessagePreviewAttachment): DrivePreviewKind {
  if (att.preview_kind) return att.preview_kind;
  const ct = (att.content_type ?? "").toLowerCase();
  const lower = att.filename.toLowerCase();
  if (ct === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (
    ct === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lower.endsWith(".docx")
  ) {
    return "docx";
  }
  if (ct.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(lower)) {
    return "image";
  }
  if (ct.startsWith("text/") || /\.(txt|csv|tsv|md|json|xml|log)$/i.test(lower)) {
    return "text";
  }
  return "unsupported";
}

type LoadedMailboxAttachment = {
  messageId: string;
  attachmentKey: string;
  blob: Blob;
  contentType: string;
  fileName: string;
  textContent: string | null;
};

function MailboxAttachmentPreviewPanel({
  messageId,
  attachment,
  downloading,
  onDownload,
  onClose,
}: {
  messageId: string;
  attachment: MailboxMessagePreviewAttachment;
  downloading: boolean;
  onDownload: () => void;
  onClose: () => void;
}) {
  const attachmentKey = attachment.attachment_key ?? "";
  const previewKind = resolveAttachmentPreviewKind(attachment);
  const [loaded, setLoaded] = useState<LoadedMailboxAttachment | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageZoom, setImageZoom] = useState(1);

  useEffect(() => {
    setLoaded(null);
    setError(null);
    setImageZoom(1);
    if (!attachmentKey || previewKind === "unsupported") {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void fetchMailboxAttachmentContent(messageId, attachmentKey, controller.signal)
      .then(async ({ blob, headers, contentType }) => {
        if (controller.signal.aborted) return;
        const fallback = nameWithExtension(
          attachment.filename,
          contentType || attachment.content_type,
          "attachment.bin",
        );
        const fileName = fileNameFromDisposition(
          headers.get("content-disposition"),
          fallback,
        );
        const textContent = previewKind === "text" ? await blob.text() : null;
        if (controller.signal.aborted) return;
        setLoaded({
          messageId,
          attachmentKey,
          blob,
          contentType,
          fileName,
          textContent,
        });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setError(apiErrorMessage(caught, "Could not load attachment preview."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attachment.content_type, attachment.filename, attachmentKey, messageId, previewKind, reloadToken]);

  useEffect(() => {
    if (!loaded || previewKind !== "image") {
      setImageUrl(null);
      return;
    }
    const nextUrl = URL.createObjectURL(loaded.blob);
    setImageUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [loaded, previewKind]);

  const activeContent =
    loaded && loaded.messageId === messageId && loaded.attachmentKey === attachmentKey
      ? loaded
      : null;

  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (panelRef.current && typeof panelRef.current.scrollIntoView === "function") {
      panelRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [messageId, attachmentKey]);

  return (
    <div
      ref={panelRef}
      className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-white p-3.5"
      data-testid="mailbox-attachment-preview-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line)] pb-2.5">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-[var(--color-ink)]">
            {attachment.filename}
          </div>
          <div className="text-xs text-[var(--color-mute)]">
            Read-only attachment preview
            {[attachment.content_type, formatBytes(attachment.size_bytes)].filter(Boolean).length >
            0
              ? ` · ${[attachment.content_type, formatBytes(attachment.size_bytes)]
                  .filter(Boolean)
                  .join(" · ")}`
              : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={downloading}
            data-testid="mailbox-attachment-preview-download"
            onClick={onDownload}
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden />
            )}
            Download
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="mailbox-attachment-preview-close"
            onClick={onClose}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            Close
          </Button>
        </div>
      </div>

      {previewKind === "unsupported" ? (
        <div
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-6 py-8 text-center"
          data-testid="mailbox-attachment-preview-unsupported"
        >
          <FileWarning className="h-7 w-7 text-[var(--color-mute)]" aria-hidden />
          <p className="text-sm font-medium text-[var(--color-ink)]">
            Inline preview is not supported for this file format
          </p>
          <p className="text-xs text-[var(--color-mute)]">
            Use Download above to open the attachment in its native application.
          </p>
        </div>
      ) : loading ? (
        <div
          className="flex items-center justify-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] py-10 text-sm text-[var(--color-mute)]"
          role="status"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading attachment preview…
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] p-3.5 text-sm text-[var(--color-warning-700)]"
        >
          <span>{error}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setReloadToken((n) => n + 1)}
          >
            Retry
          </Button>
        </div>
      ) : activeContent ? (
        previewKind === "pdf" ? (
          <div className="min-h-[55vh]" data-testid="mailbox-attachment-preview-pdf">
            <PDFViewer
              url={`/api/mailbox/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentKey)}/content`}
              file={activeContent.blob}
              filename={activeContent.fileName}
              allowDownload={false}
            />
          </div>
        ) : previewKind === "docx" ? (
          <div className="flex h-[55vh] flex-col" data-testid="mailbox-attachment-preview-docx">
            <DocxViewer blob={activeContent.blob} filename={activeContent.fileName} />
          </div>
        ) : previewKind === "image" && imageUrl ? (
          <div
            className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3"
            data-testid="mailbox-attachment-preview-image"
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
            <div className="flex max-h-[55vh] items-center justify-center overflow-auto rounded bg-white p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt={attachment.filename}
                style={{ transform: `scale(${imageZoom})`, transformOrigin: "top center" }}
                className="max-h-[50vh] max-w-full object-contain transition-transform"
              />
            </div>
          </div>
        ) : previewKind === "text" ? (
          <pre
            className="max-h-[55vh] overflow-auto rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4 tabular-nums text-xs leading-relaxed text-[var(--color-ink)] whitespace-pre-wrap break-words"
            data-testid="mailbox-attachment-preview-text"
          >
            {activeContent.textContent ?? ""}
          </pre>
        ) : null
      ) : null}
    </div>
  );
}

const URL_SPLIT_RE = /(https?:\/\/[^\s<>"')]+)/gi;

function renderLinkifiedText(text: string): ReactNode[] {
  const parts = text.split(URL_SPLIT_RE);
  return parts.map((part, index) => {
    if (index % 2 === 1) {
      const safe = externalHref(part);
      if (safe) {
        return (
          <a
            key={index}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-[var(--color-brand-700)] underline"
          >
            {part}
          </a>
        );
      }
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

function renderSanitizedDomNode(node: ChildNode, key: string): ReactNode {
  if (node.nodeType === 3) {
    return renderLinkifiedText(node.textContent ?? "");
  }
  if (node.nodeType !== 1) return null;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const children = Array.from(el.childNodes).map((child, idx) =>
    renderSanitizedDomNode(child, `${key}-${idx}`),
  );
  switch (tag) {
    case "br":
      return <br key={key} />;
    case "hr":
      return <hr key={key} className="my-3 border-[var(--color-line)]" />;
    case "p":
      return (
        <p key={key} className="mb-2.5 last:mb-0">
          {children}
        </p>
      );
    case "div":
      return (
        <div key={key} className="mb-1.5 last:mb-0">
          {children}
        </div>
      );
    case "strong":
    case "b":
      return <strong key={key}>{children}</strong>;
    case "em":
    case "i":
      return <em key={key}>{children}</em>;
    case "u":
      return <u key={key}>{children}</u>;
    case "ul":
      return (
        <ul key={key} className="mb-2 list-disc pl-5">
          {children}
        </ul>
      );
    case "ol":
      return (
        <ol key={key} className="mb-2 list-decimal pl-5">
          {children}
        </ol>
      );
    case "li":
      return <li key={key}>{children}</li>;
    case "blockquote":
      return (
        <blockquote
          key={key}
          className="my-2 border-l border-[var(--color-line)] pl-3 text-[var(--color-mute)]"
        >
          {children}
        </blockquote>
      );
    case "pre":
      return (
        <pre
          key={key}
          className="my-2 overflow-x-auto rounded bg-[var(--color-bg)] p-2 tabular-nums text-xs"
        >
          {children}
        </pre>
      );
    case "code":
      return (
        <code key={key} className="rounded bg-[var(--color-bg)] px-1 tabular-nums text-xs">
          {children}
        </code>
      );
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return (
        <p key={key} className="mb-2 font-semibold text-[var(--color-ink)]">
          {children}
        </p>
      );
    case "a": {
      const safe = externalHref(el.getAttribute("href"));
      if (safe) {
        return (
          <a
            key={key}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-[var(--color-brand-700)] underline"
          >
            {children}
          </a>
        );
      }
      return <span key={key}>{children}</span>;
    }
    default:
      return <Fragment key={key}>{children}</Fragment>;
  }
}

function FormattedEmailBody({
  bodyHtml,
  bodyText,
}: {
  bodyHtml: string | null;
  bodyText: string | null;
}) {
  const renderedHtml = useMemo(() => {
    if (!bodyHtml || typeof DOMParser === "undefined") return null;
    try {
      const parsed = new DOMParser().parseFromString(bodyHtml, "text/html");
      const nodes = Array.from(parsed.body.childNodes)
        .map((child, idx) => renderSanitizedDomNode(child, `node-${idx}`))
        .filter(Boolean);
      return nodes.length > 0 ? nodes : null;
    } catch {
      return null;
    }
  }, [bodyHtml]);

  if (renderedHtml) {
    return (
      <div
        className="text-sm leading-relaxed text-[var(--color-ink)]"
        data-testid="mailbox-preview-body"
      >
        {renderedHtml}
      </div>
    );
  }

  if (bodyText) {
    const paragraphs = bodyText.split(/\n{2,}/);
    return (
      <div
        className="space-y-3 text-sm leading-relaxed text-[var(--color-ink)]"
        data-testid="mailbox-preview-body"
      >
        {paragraphs.map((paragraph, pIndex) => {
          const lines = paragraph.split("\n");
          return (
            <p key={pIndex} className="whitespace-pre-wrap break-words">
              {lines.map((line, lIndex) => (
                <Fragment key={lIndex}>
                  {renderLinkifiedText(line)}
                  {lIndex < lines.length - 1 ? <br /> : null}
                </Fragment>
              ))}
            </p>
          );
        })}
      </div>
    );
  }

  return (
    <p className="text-sm text-[var(--color-mute)]" data-testid="mailbox-preview-body">
      No email body available.
    </p>
  );
}

function MessageRow({
  row,
  selected,
  onSelected,
  matterId,
  onAction,
  onView,
  busy,
}: {
  row: MailboxMessageImportRecord;
  selected: boolean;
  onSelected: (checked: boolean) => void;
  matterId: string;
  onAction: (action: "link_metadata" | "request_content_import" | "ignore") => void;
  onView: () => void;
  busy: boolean;
}) {
  return (
    <div
      className="grid gap-3 border-b border-[var(--color-line)] px-4 py-3 last:border-b-0 lg:grid-cols-[32px_1.4fr_1fr_auto]"
      data-testid={`mailbox-row-${row.id}`}
    >
      <label className="flex items-center">
        <input
          aria-label={`Select ${row.subject ?? row.provider_message_id}`}
          checked={selected}
          className="h-4 w-4"
          type="checkbox"
          onChange={(event) => onSelected(event.target.checked)}
        />
      </label>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-[var(--color-ink)]">
            {row.subject || "(no subject)"}
          </span>
          <Badge tone={statusTone(row.status)}>{statusLabel(row.status)}</Badge>
          <Badge tone="neutral">{enumLabel(row.provider)}</Badge>
        </div>
        <div className="mt-1 line-clamp-2 text-sm text-[var(--color-mute)]">
          {row.snippet || "No snippet"}
        </div>
        <div className="mt-1 text-xs text-[var(--color-mute)]">
          {row.sender_name || "Unknown sender"} · {when(row.occurred_at)}
        </div>
      </div>
      <div className="min-w-0 text-xs text-[var(--color-mute)]">
        <div>
          Matter: <MatterName matterId={row.matter_id} fallback="unlinked" />
        </div>
        {row.matter_id || matterId ? null : (
          <div className="mt-1">Choose a Matter for Link and Request above to link this message.</div>
        )}
        <div data-testid={`mailbox-attachment-count-${row.id}`}>
          Attachments: {row.attachment_count}
        </div>
        {row.last_error_redacted ? (
          <div className="mt-1 text-[var(--color-warning-800)]">{row.last_error_redacted}</div>
        ) : null}
      </div>
      <div className="flex flex-col items-start gap-1.5 lg:items-end">
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || (!row.matter_id && !matterId)}
            onClick={() => onAction("link_metadata")}
          >
            Link
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || (!row.matter_id && !matterId)}
            onClick={() => onAction("request_content_import")}
          >
            Request
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onAction("ignore")}
          >
            Ignore
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-full lg:w-auto"
          data-testid={`mailbox-view-${row.id}`}
          onClick={onView}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden />
          View
        </Button>
      </div>
    </div>
  );
}

export default function MailboxPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [provider, setProvider] = useState<"gmail" | "outlook_mail" | "">("");
  const [matterId, setMatterId] = useState("");
  const [matterBlocked, setMatterBlocked] = useState<string | null>(null);
  const actionMatterId = matterBlocked ? "" : matterId;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewingRow, setViewingRow] = useState<MailboxMessageImportRecord | null>(null);
  const [previewingAttachment, setPreviewingAttachment] =
    useState<MailboxMessagePreviewAttachment | null>(null);
  const [downloadingAttachmentKey, setDownloadingAttachmentKey] = useState<string | null>(null);

  useEffect(() => {
    setPreviewingAttachment(null);
    setDownloadingAttachmentKey(null);
  }, [viewingRow?.id]);

  const query = useQuery({
    queryKey: ["mailbox-imports", status, provider],
    queryFn: () =>
      fetchMailboxImports({
        provider: provider || undefined,
        status: status || undefined,
        limit: 75,
      }),
  });
  const connectionQuery = useQuery({
    queryKey: ["mailbox", "gmail", "status"],
    queryFn: fetchGmailMailboxStatus,
  });
  const previewQuery = useQuery({
    queryKey: ["mailbox-preview", viewingRow?.id],
    queryFn: () => fetchMailboxMessagePreview(viewingRow!.id),
    enabled: Boolean(viewingRow),
  });

  const connected =
    connectionQuery.data?.connections.some((connection) => connection.status === "connected") ??
    false;
  const needsReconnect =
    connectionQuery.data?.connections.some((connection) => connection.status === "error") ?? false;
  const connectMutation = useMutation({
    mutationFn: startGmailMailboxConnection,
    onSuccess: (result) => {
      const safeUrl = safeExternalHttpsUrl(result.auth_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
        return;
      }
      toast.error(result.unavailable_reason ?? "Gmail connection is unavailable.");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not connect Gmail.")),
  });
  const rows = query.data?.imports ?? [];
  const selectedRows = useMemo(
    () => rows.filter((row) => selected.has(row.id)),
    [rows, selected],
  );
  const syncMutation = useMutation({
    mutationFn: () => importRecentGmailMessages({ limit: 25 }),
    onSuccess: () => {
      toast.success("Gmail metadata synced");
      queryClient.invalidateQueries({ queryKey: ["mailbox-imports"] });
      queryClient.invalidateQueries({ queryKey: ["mailbox", "gmail", "status"] });
    },
    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["mailbox", "gmail", "status"] });
      toast.error(apiErrorMessage(error, "Could not sync Gmail metadata."));
    },
  });
  const reviewMutation = useMutation({
    mutationFn: (input: {
      importId: string;
      action: "link_metadata" | "request_content_import" | "ignore";
    }) =>
      reviewMailboxImport({
        importId: input.importId,
        action: input.action,
        matterId: actionMatterId || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mailbox-imports"] });
      setSelected(new Set());
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not review message.")),
  });
  const bulkIgnore = async () => {
    let ignored = 0;
    let failed = 0;
    for (const row of selectedRows) {
      try {
        await reviewMutation.mutateAsync({ importId: row.id, action: "ignore" });
        ignored += 1;
      } catch {
        failed += 1;
      }
    }
    if (failed === 0) {
      toast.success(
        ignored === 1 ? "Selected message ignored" : `${ignored} selected messages ignored`,
      );
    } else if (ignored > 0) {
      toast.error(`Ignored ${ignored} message(s), but ${failed} could not be updated.`);
    }
  };

  const preview = previewQuery.data;

  const handleDownloadAttachment = async (att: MailboxMessagePreviewAttachment) => {
    if (!preview || !att.attachment_key) return;
    setDownloadingAttachmentKey(att.attachment_key);
    try {
      const { blob, headers, contentType } = await fetchMailboxAttachmentContent(
        preview.id,
        att.attachment_key,
        undefined,
        { download: true },
      );
      const fallback = nameWithExtension(
        att.filename,
        contentType || att.content_type,
        "attachment.bin",
      );
      const fileName = fileNameFromDisposition(headers.get("content-disposition"), fallback);
      saveBlob(blob, fileName);
      toast.success(`Downloaded ${fileName}`);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not download attachment."));
    } finally {
      setDownloadingAttachmentKey((current) =>
        current === att.attachment_key ? null : current,
      );
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Mailbox"
        description="Emails from Gmail and Outlook waiting to be filed to a matter."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={selectedRows.length === 0 || reviewMutation.isPending}
              onClick={bulkIgnore}
            >
              Ignore selected
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={connectMutation.isPending || connectionQuery.isPending}
              onClick={() => connectMutation.mutate()}
            >
              {connected || needsReconnect ? "Reconnect Gmail" : "Connect Gmail"}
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
              Sync Gmail
            </Button>
          </div>
        }
      />
      <NoticesViews current="mailbox" />

      {needsReconnect ? (
        <p role="status" className="text-sm text-[var(--color-warning-800)]">
          Gmail authorization needs to be reconnected. Existing mailbox items are retained.
        </p>
      ) : null}

      <Card>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <div>
            <Label htmlFor="mailbox-provider">Provider</Label>
            <select
              id="mailbox-provider"
              className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={provider}
              onChange={(event) => setProvider(event.target.value as typeof provider)}
            >
              <option value="">All</option>
              <option value="gmail">Gmail</option>
              <option value="outlook_mail">Outlook</option>
            </select>
          </div>
          <div className="min-w-0">
            <Label htmlFor="mailbox-status">Status</Label>
            <select
              id="mailbox-status"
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
              id="mailbox-matter"
              label="Matter for Link and Request"
              searchLabel="Search Matters for Link and Request"
              value={matterId}
              disabledReason={matterBlockedReason}
              error={matterBlocked ? `This Matter cannot be used: ${matterBlocked}.` : null}
              onChange={(next, matter) => {
                setMatterId(next);
                setMatterBlocked(matter ? matterBlockedReason(matter) : null);
              }}
            />
            <p className="mt-1 text-xs text-[var(--color-mute)]">
              Used for messages not yet linked. A linked message stays on its Matter unless you
              choose another here.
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
          title="Could not load mailbox queue"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={Mail} title="No message candidates" description="The queue is empty." />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Messages</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {rows.map((row) => (
              <MessageRow
                key={row.id}
                row={row}
                selected={selected.has(row.id)}
                matterId={actionMatterId}
                busy={reviewMutation.isPending}
                onSelected={(checked) => {
                  const next = new Set(selected);
                  if (checked) next.add(row.id);
                  else next.delete(row.id);
                  setSelected(next);
                }}
                onAction={(action) => reviewMutation.mutate({ importId: row.id, action })}
                onView={() => setViewingRow(row)}
              />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex items-center gap-3 text-sm text-[var(--color-mute)]">
          <Inbox className="h-4 w-4" aria-hidden />
          Viewing an email opens a read-only preview without storing raw bodies or linking to a
          matter.
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(viewingRow)}
        onOpenChange={(open) => {
          if (!open) {
            setViewingRow(null);
            setPreviewingAttachment(null);
          }
        }}
      >
        <DialogContent
          className={
            previewingAttachment
              ? "max-h-[92vh] overflow-y-auto sm:max-w-5xl"
              : "max-h-[90vh] overflow-y-auto sm:max-w-3xl"
          }
          data-testid="mailbox-preview-dialog"
        >
          <DialogHeader>
            <DialogTitle className="break-words pr-6">
              {preview?.subject || viewingRow?.subject || "(no subject)"}
            </DialogTitle>
            <DialogDescription>
              Read-only email view. Opening this preview does not link, request, or ignore the
              message.
            </DialogDescription>
          </DialogHeader>

          {previewQuery.isPending ? (
            <div className="flex items-center gap-2 py-8 text-sm text-[var(--color-mute)]" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Loading email content…
            </div>
          ) : previewQuery.isError ? (
            <QueryErrorState
              title="Could not load email preview"
              error={previewQuery.error}
              onRetry={previewQuery.refetch}
            />
          ) : preview ? (
            <div className="space-y-4">
              <dl className="grid gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3.5 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-[var(--color-mute)]">
                    Sender
                  </dt>
                  <dd className="mt-0.5 text-[var(--color-ink)]" data-testid="mailbox-preview-sender">
                    {preview.sender_name || "Unknown sender"}
                    {preview.sender_email ? ` <${preview.sender_email}>` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[var(--color-mute)]">
                    Recipient
                  </dt>
                  <dd className="mt-0.5 text-[var(--color-ink)]" data-testid="mailbox-preview-recipient">
                    {preview.recipient || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[var(--color-mute)]">
                    Date / time
                  </dt>
                  <dd className="mt-0.5 text-[var(--color-ink)]" data-testid="mailbox-preview-date">
                    {when(preview.received_at)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[var(--color-mute)]">
                    Status
                  </dt>
                  <dd className="mt-0.5">
                    <Badge tone={statusTone(preview.status)}>{statusLabel(preview.status)}</Badge>
                  </dd>
                </div>
              </dl>

              {preview.fallback_reason ? (
                <p className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]">
                  {preview.fallback_reason}
                </p>
              ) : null}

              <div className="rounded-lg border border-[var(--color-line)] bg-white p-4">
                <FormattedEmailBody bodyHtml={preview.body_html} bodyText={preview.body_text} />
              </div>

              <div
                className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3.5"
                data-testid="mailbox-preview-attachments"
              >
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--color-ink)]">
                  <Paperclip className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                  <span>Attachments ({preview.attachment_count})</span>
                </div>
                {preview.attachments.length === 0 ? (
                  <p className="mt-1.5 text-xs text-[var(--color-mute)]">
                    No regular attachments on this email.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-[var(--color-line)] rounded border border-[var(--color-line)] bg-white">
                    {preview.attachments.map((att, idx) => {
                      const canDownload = Boolean(att.downloadable && att.attachment_key);
                      const canPreview = Boolean(canDownload && att.preview_supported);
                      const isDownloading =
                        Boolean(att.attachment_key) &&
                        downloadingAttachmentKey === att.attachment_key;
                      const isActivePreview =
                        Boolean(att.attachment_key) &&
                        previewingAttachment?.attachment_key === att.attachment_key;
                      const keyId = att.attachment_key ?? att.id ?? String(idx);
                      return (
                        <li
                          key={att.id ?? att.attachment_key ?? `${att.filename}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            {canDownload ? (
                              <button
                                type="button"
                                className="text-left font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline disabled:text-[var(--color-disabled-text)]"
                                disabled={isDownloading}
                                data-testid={`mailbox-attachment-open-${keyId}`}
                                onClick={() => {
                                  if (canPreview) {
                                    setPreviewingAttachment(att);
                                  } else {
                                    void handleDownloadAttachment(att);
                                  }
                                }}
                              >
                                {att.filename}
                              </button>
                            ) : (
                              <span className="font-medium text-[var(--color-ink)]">
                                {att.filename}
                              </span>
                            )}
                            <span className="ml-2 text-[var(--color-mute)]">
                              {[att.content_type, formatBytes(att.size_bytes)]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            {!canDownload ? (
                              <p
                                className="mt-0.5 text-xs text-[var(--color-mute)]"
                                data-testid={`mailbox-attachment-unavailable-${idx}`}
                              >
                                Reconnect mailbox or import to matter to download
                              </p>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {att.status ? (
                              <Badge tone="neutral">{enumLabel(att.status)}</Badge>
                            ) : null}
                            {canPreview ? (
                              <Button
                                type="button"
                                size="sm"
                                variant={isActivePreview ? "secondary" : "outline"}
                                data-testid={`mailbox-attachment-preview-btn-${keyId}`}
                                onClick={() => setPreviewingAttachment(att)}
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden />
                                Preview
                              </Button>
                            ) : null}
                            {canDownload ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isDownloading}
                                data-testid={`mailbox-attachment-download-btn-${keyId}`}
                                onClick={() => void handleDownloadAttachment(att)}
                              >
                                {isDownloading ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                                ) : (
                                  <Download className="h-3.5 w-3.5" aria-hidden />
                                )}
                                Download
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {previewingAttachment && previewingAttachment.attachment_key ? (
                <MailboxAttachmentPreviewPanel
                  messageId={preview.id}
                  attachment={previewingAttachment}
                  downloading={downloadingAttachmentKey === previewingAttachment.attachment_key}
                  onDownload={() => void handleDownloadAttachment(previewingAttachment)}
                  onClose={() => setPreviewingAttachment(null)}
                />
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
