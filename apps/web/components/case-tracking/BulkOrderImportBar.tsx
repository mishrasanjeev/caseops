"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  Loader2,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { enqueueBulkOrderImportJob } from "@/lib/api/ai-jobs";
import {
  fetchBulkOrderImportPreview,
  type BulkOrderImportJobRecord,
} from "@/lib/api/dec22-enhancements";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import { formatLegalDate } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";

/**
 * Case Tracking Bulk Order & Judgment Import Bar ("Download All Files", IMP-001).
 *
 * Previews all downloadable order/judgment updates for the selected bookmark, asks
 * confirmation before importing server-side into the linked Matter's Documents tab,
 * reports per-file imported / duplicate / failed / date-review-required outcomes,
 * offers Retry Failed, and links directly to the linked Matter's Documents tab.
 */
export function BulkOrderImportBar({ bookmarkId }: { bookmarkId: string }) {
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [activeJob, setActiveJob] = useState<BulkOrderImportJobRecord | null>(null);
  const [lastRetryJobId, setLastRetryJobId] = useState<string | null>(null);

  // Reset active job display whenever the user switches to a different bookmark.
  useEffect(() => {
    setActiveJob(null);
    setConfirmOpen(false);
    setLastRetryJobId(null);
  }, [bookmarkId]);

  const previewQuery = useQuery({
    queryKey: ["case-tracking", "bulk-order-import-preview", bookmarkId],
    queryFn: () => fetchBulkOrderImportPreview(bookmarkId),
    enabled: Boolean(bookmarkId),
  });

  const asyncImport = useAsyncAiJob<BulkOrderImportJobRecord>({
    kind: "bulk_order_import",
    resourceId: bookmarkId,
    enabled: Boolean(bookmarkId),
    autoResume: true,
    onCompleted: async (job) => {
      if (job && job.id) {
        setActiveJob(job);
      }
      setConfirmOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["case-tracking", "bulk-order-import-preview", bookmarkId],
        }),
        job?.matter_id
          ? queryClient.invalidateQueries({ queryKey: ["matters", job.matter_id] })
          : Promise.resolve(),
      ]);
      if (job?.failed_files > 0) {
        toast.warning(
          `Imported ${job.imported_files} file(s); ${job.failed_files} failed and can be retried.`,
        );
      } else if (job) {
        toast.success(
          `Imported ${job.imported_files} file(s) into Matter ${job.matter_code ?? ""} (${job.duplicate_files} duplicate skipped).`,
        );
      }
    },
    onFailed: (err) => {
      toast.error(err.message);
    },
  });

  const triggerImport = async (retryJobId: string | null = null) => {
    setLastRetryJobId(retryJobId);
    const created = await asyncImport.start(
      () =>
        enqueueBulkOrderImportJob(
          bookmarkId,
          retryJobId ? { retryJobId } : undefined,
        ),
      { resourceId: bookmarkId },
    );
    if (created) {
      setConfirmOpen(false);
    }
  };

  if (previewQuery.isPending) {
    return (
      <div className="mb-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/50 px-3 py-2 text-xs text-[var(--color-mute)]">
        Checking order and judgment files available for bulk import…
      </div>
    );
  }

  if (previewQuery.isError || !previewQuery.data) {
    return null;
  }

  const preview = previewQuery.data;
  const totalCount = preview.available_count;
  const newCount = Math.max(0, totalCount - preview.already_imported_count);
  const matterLabel = [preview.matter_code, preview.matter_title].filter(Boolean).join(" — ");

  let disabledReason: string | null = null;
  if (!preview.matter_id) {
    disabledReason = "Link this tracked case to a Matter first to import files into Matter Documents.";
  } else if (!preview.can_upload_documents) {
    disabledReason =
      preview.permission_reason ?? "You do not have permission to upload documents to this Matter.";
  } else if (totalCount === 0) {
    disabledReason = "No order or judgment files are currently available for bulk import.";
  }

  const isBusy = asyncImport.isActive;

  return (
    <div
      className="mb-4 space-y-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-3"
      data-testid="bulk-order-import-bar"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[var(--color-ink)]">
              Bulk Order &amp; Judgment Import
            </span>
            {preview.already_imported_count > 0 ? (
              <Badge tone="neutral">
                {preview.already_imported_count} already in Matter Documents
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-[var(--color-mute)]">
            {disabledReason ??
              "Imports all available order/judgment files directly into the linked Matter's Documents section — no local download required."}
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={Boolean(disabledReason) || isBusy}
          onClick={() => setConfirmOpen(true)}
          className="shrink-0 whitespace-nowrap"
          data-testid="bulk-order-import-btn"
        >
          {isBusy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Importing…
            </>
          ) : (
            <>
              <DownloadCloud className="h-4 w-4" aria-hidden /> Download All Files ({totalCount})
            </>
          )}
        </Button>
      </div>

      {asyncImport.isActive || asyncImport.lastError ? (
        <AsyncJobStatusBanner
          actionLabel="Bulk order import"
          job={asyncImport.job}
          isActive={asyncImport.isActive}
          isCancelling={asyncImport.isCancelling}
          elapsedSeconds={asyncImport.elapsedSeconds}
          pollErrorCount={asyncImport.pollErrorCount}
          error={asyncImport.lastError}
          onCancel={() => void asyncImport.cancel()}
          onRetry={() => void triggerImport(lastRetryJobId)}
          onRefresh={() => {
            void previewQuery.refetch();
            asyncImport.clearError();
          }}
          onDismiss={asyncImport.clearError}
        />
      ) : null}

      {confirmOpen ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !asyncImport.isStarting) setConfirmOpen(false);
          }}
          title={`Import ${totalCount} order/judgment ${totalCount === 1 ? "file" : "files"} into Matter ${matterLabel || preview.matter_id}?`}
          description={
            preview.already_imported_count > 0
              ? `${newCount} new file(s) will be saved to Matter Documents and ${preview.already_imported_count} already-imported file(s) will be skipped automatically without creating duplicates. All imports happen server-side.`
              : "All files will be fetched server-side and saved into the Matter's Documents section under Orders & Judgments. Nothing is downloaded to your device."
          }
          confirmLabel="Continue"
          pendingLabel="Starting import…"
          onConfirm={() => triggerImport(null)}
          errorFallback="Could not complete bulk order import."
          testId="bulk-order-import-confirm-dialog"
        />
      ) : null}

      {activeJob ? (
        <div
          className="space-y-2 rounded-md border border-[var(--color-line)] bg-white p-3"
          data-testid="bulk-order-import-result"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeJob.failed_files > 0 ? (
                <AlertTriangle className="h-4 w-4 text-[var(--color-warning-600)]" aria-hidden />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-[var(--color-success-600)]" aria-hidden />
              )}
              <span className="text-xs font-semibold text-[var(--color-ink)]">
                Import {enumLabel(activeJob.status).toLowerCase()}
              </span>
              <Badge tone="success">{activeJob.imported_files} imported</Badge>
              {activeJob.duplicate_files > 0 ? (
                <Badge tone="neutral">{activeJob.duplicate_files} duplicate skipped</Badge>
              ) : null}
              {activeJob.failed_files > 0 ? (
                <Badge tone="warning">{activeJob.failed_files} failed</Badge>
              ) : null}
              {activeJob.review_required_files > 0 ? (
                <Badge tone="warning">
                  {activeJob.review_required_files} date review required
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeJob.failed_files > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void triggerImport(activeJob.id)}
                  data-testid="bulk-order-import-retry-btn"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Retry failed
                </Button>
              ) : null}
              <Link
                href={`/app/matters/${encodeURIComponent(activeJob.matter_id)}/documents`}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-brand-700)] hover:underline"
                data-testid="bulk-order-import-open-docs"
              >
                Open Matter Documents <ExternalLink className="h-3 w-3" aria-hidden />
              </Link>
            </div>
          </div>

          {activeJob.items.length > 0 ? (
            <ul className="divide-y divide-[var(--color-line-2)] text-xs">
              {activeJob.items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-[var(--color-ink)]">{item.source_title}</span>
                    <span className="ml-2 text-[var(--color-mute)]">
                      {item.source_order_date
                        ? formatLegalDate(item.source_order_date)
                        : "Date missing — review required"}
                    </span>
                    {item.error_message ? (
                      <p className="text-xs text-[var(--color-danger-text)]">
                        {item.error_message}
                      </p>
                    ) : null}
                  </div>
                  <Badge
                    tone={
                      item.status === "imported"
                        ? "success"
                        : item.status === "failed"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {enumLabel(item.status)}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
