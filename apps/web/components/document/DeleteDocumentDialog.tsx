"use client";

// Delete a matter document (Aishwarya 2026-12-03, US-075). Rendered only for a
// member holding documents:delete. The dialog lists every record linked to the
// document before anything happens: blockers must be resolved first; the rest
// say what deleting does to them. Nothing is destroyed; the server retains the
// file and hides it everywhere. Errors stay inside the dialog.
//
// Kept inside the documents feature on purpose: a shared confirmation
// primitive for other surfaces is being built separately.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  deleteMatterDocument,
  fetchMatterDocumentDeletionPreview,
  type MatterDocumentDeletionResult,
  type MatterDocumentDependency,
} from "@/lib/api/endpoints";
import { internalAppHref } from "@/lib/safe-href";

export const MIN_DELETE_REASON_LENGTH = 3;

export function documentDeletionPreviewQueryKey(matterId: string, attachmentId: string) {
  return ["matters", matterId, "attachments", attachmentId, "deletion-preview"] as const;
}

export function DeleteDocumentDialog({
  matterId,
  document,
  onClose,
  onDeleted,
}: {
  matterId: string;
  /** The document to delete; null keeps the dialog closed. */
  document: { id: string; name: string } | null;
  onClose: () => void;
  onDeleted: (result: MatterDocumentDeletionResult) => void | Promise<void>;
}) {
  return (
    <Dialog open={document !== null} onOpenChange={(open) => (open ? null : onClose())}>
      {document ? (
        <DialogContent className="max-w-xl" data-testid="delete-document-dialog">
          <DialogHeader>
            <DialogTitle>Delete document</DialogTitle>
            <DialogDescription>
              Delete{" "}
              <span className="font-medium text-[var(--color-ink-2)]">{document.name}</span> from
              this matter. Review what is linked to it first.
            </DialogDescription>
          </DialogHeader>
          <DeleteDocumentForm
            key={document.id}
            matterId={matterId}
            attachmentId={document.id}
            onClose={onClose}
            onDeleted={onDeleted}
          />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function DependencyList({
  rows,
  testId,
  blocking,
}: {
  rows: MatterDocumentDependency[];
  testId: string;
  blocking: boolean;
}) {
  return (
    <ul className="flex flex-col divide-y divide-[var(--color-line-2)] rounded-md border border-[var(--color-line)]" data-testid={testId}>
      {rows.map((row, index) => (
        <li
          key={`${row.kind}-${row.record_id ?? index}`}
          className="flex flex-col gap-0.5 px-3 py-2 text-sm"
          data-testid={`delete-document-dependency-${row.kind}`}
        >
          <span
            className={
              blocking
                ? "font-medium text-[var(--color-danger-text)]"
                : "font-medium text-[var(--color-ink)]"
            }
          >
            {row.label}
          </span>
          <span className="text-xs text-[var(--color-mute)]">{row.detail}</span>
          {internalAppHref(row.href) ? (
            <Link
              href={internalAppHref(row.href)!}
              className="text-xs font-medium text-[var(--color-ink-2)] underline underline-offset-2"
            >
              Open
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function DeleteDocumentForm({
  matterId,
  attachmentId,
  onClose,
  onDeleted,
}: {
  matterId: string;
  attachmentId: string;
  onClose: () => void;
  onDeleted: (result: MatterDocumentDeletionResult) => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const queryKey = documentDeletionPreviewQueryKey(matterId, attachmentId);
  const preview = useQuery({
    queryKey,
    queryFn: () => fetchMatterDocumentDeletionPreview({ matterId, attachmentId }),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  const mutation = useMutation({
    mutationFn: () => {
      if (!preview.data) throw new Error("Wait for the linked records to load.");
      return deleteMatterDocument({
        matterId,
        attachmentId,
        reason: reason.trim(),
        expectedDependencyFingerprint: preview.data.dependency_fingerprint,
      });
    },
    onMutate: () => setError(null),
    onSuccess: async (result) => {
      await onDeleted(result);
    },
    onError: async (err) => {
      // A changed or blocking dependency list comes back with the current
      // list: reload it so the user decides on what is true now.
      if (isApiErrorShape(err) && err.status === 409) {
        await queryClient.invalidateQueries({ queryKey });
      }
      setError(apiErrorMessage(err, "Could not delete the document."));
    },
  });

  if (preview.isPending) {
    return <Skeleton className="h-40 w-full" data-testid="delete-document-loading" />;
  }
  if (preview.isError) {
    return (
      <QueryErrorState
        title="Could not load what is linked to this document"
        error={preview.error}
        onRetry={() => void preview.refetch()}
      />
    );
  }
  const data = preview.data;
  if (data.already_deleted) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[var(--color-ink-2)]" data-testid="delete-document-already">
          This document was already deleted.
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </div>
    );
  }
  const trimmedReason = reason.trim();
  // Never submit a fingerprint from a preview that is being refreshed.
  const canDelete =
    data.deletable &&
    trimmedReason.length >= MIN_DELETE_REASON_LENGTH &&
    !mutation.isPending &&
    !preview.isFetching;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canDelete) mutation.mutate();
      }}
    >
      {data.blocking.length > 0 ? (
        <section className="flex flex-col gap-2" aria-labelledby="delete-document-blocking-title">
          <h3
            id="delete-document-blocking-title"
            className="flex items-center gap-1.5 text-sm font-semibold text-[var(--color-danger-text)]"
          >
            <AlertTriangle className="h-4 w-4" aria-hidden /> Resolve before deleting
          </h3>
          <DependencyList rows={data.blocking} blocking testId="delete-document-blocking" />
        </section>
      ) : null}
      <section className="flex flex-col gap-2" aria-labelledby="delete-document-linked-title">
        <h3 id="delete-document-linked-title" className="text-sm font-semibold text-[var(--color-ink)]">
          Linked records
        </h3>
        {data.informational.length > 0 ? (
          <DependencyList
            rows={data.informational}
            blocking={false}
            testId="delete-document-dependencies"
          />
        ) : (
          <p className="text-sm text-[var(--color-mute)]" data-testid="delete-document-no-dependencies">
            No other records use this document.
          </p>
        )}
      </section>
      <p className="text-xs text-[var(--color-mute)]" data-testid="delete-document-retention">
        {data.retention_note}
      </p>
      {data.deletable ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="delete-document-reason">Reason for deleting</Label>
          <Textarea
            id="delete-document-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="For example: uploaded to the wrong matter"
            maxLength={1000}
            required
            aria-describedby="delete-document-reason-hint"
            data-testid="delete-document-reason"
          />
          <span id="delete-document-reason-hint" className="text-xs text-[var(--color-mute)]">
            Recorded in the matter's audit trail.
          </span>
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-sm text-[var(--color-danger-text)]"
          data-testid="delete-document-error"
        >
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} data-testid="delete-document-cancel">
          Cancel
        </Button>
        {data.deletable ? (
          <Button
            type="submit"
            disabled={!canDelete}
            className="bg-[var(--color-danger)] hover:bg-[var(--color-danger-700)]"
            data-testid="delete-document-confirm"
          >
            {mutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden />
            )}
            Delete
          </Button>
        ) : null}
      </DialogFooter>
    </form>
  );
}
