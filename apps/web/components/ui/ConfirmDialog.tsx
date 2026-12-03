"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { apiErrorMessage } from "@/lib/api/config";

// Aishwarya 2026-12-03 row 3: a team was deleted the moment Delete was
// clicked. Every action that destroys, revokes or archives something the user
// cannot put back in place confirms here first; lib/destructive-action-audit
// fails CI when a component calls a destructive API outside this dialog.

export type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the action and the record, e.g. `Delete team "Litigation"?`. */
  title: string;
  /** What confirming changes, stated plainly. A confirmation that does not say what happens is not one. */
  description: ReactNode;
  /** Further consequences (counts, affected records) shown under the description. */
  children?: ReactNode;
  /** The destructive verb and noun, e.g. "Delete team". Never "OK" or "Yes". */
  confirmLabel: string;
  /** Shown on the confirm button while the action runs, e.g. "Deleting…". */
  pendingLabel?: string;
  cancelLabel?: string;
  /**
   * Runs the action. The dialog closes only when it resolves; when it rejects
   * the dialog stays open and shows the error, and nothing is assumed changed.
   */
  onConfirm: () => Promise<unknown>;
  /** Shown when the failure carries no message of its own. */
  errorFallback: string;
  /** True while the action cannot succeed (still loading, or refused); say why in the description. */
  confirmDisabled?: boolean;
  testId?: string;
};

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  pendingLabel,
  cancelLabel = "Cancel",
  onConfirm,
  errorFallback,
  confirmDisabled = false,
  testId = "confirm-dialog",
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // A reopened dialog starts clean; an old failure is not the new attempt's.
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const requestOpenChange = (next: boolean) => {
    // The action is in flight: closing now would hide its outcome.
    if (pending) return;
    onOpenChange(next);
  };

  const confirm = async () => {
    if (pending || confirmDisabled) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      setPending(false);
      onOpenChange(false);
    } catch (failure) {
      setPending(false);
      setError(apiErrorMessage(failure, errorFallback));
    }
  };

  return (
    <Dialog open={open} onOpenChange={requestOpenChange}>
      <DialogContent
        ref={contentRef}
        role="alertdialog"
        data-testid={testId}
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // The safe choice has focus; Enter on open never destroys anything.
          event.preventDefault();
          contentRef.current
            ?.querySelector<HTMLButtonElement>("[data-confirm-dialog-cancel]")
            ?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{title}</DialogTitle>
        </DialogHeader>
        {/* The whole consequence block is the dialog's accessible description,
            so a screen reader hears the counts and blockers, not only the lead. */}
        <DialogDescription asChild className="flex flex-col gap-2 text-[var(--color-ink-2)]">
          <div>
            <p>{description}</p>
            {children}
          </div>
        </DialogDescription>
        {error ? (
          <p
            role="alert"
            data-testid={`${testId}-error`}
            className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-sm text-[var(--color-danger-text)]"
          >
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => requestOpenChange(false)}
            disabled={pending}
            data-confirm-dialog-cancel=""
            data-testid={`${testId}-cancel`}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            className="bg-[var(--color-danger-600)] text-white shadow-none hover:bg-[var(--color-danger-700)]"
            onClick={() => void confirm()}
            disabled={pending || confirmDisabled}
            aria-busy={pending || undefined}
            data-testid={`${testId}-confirm`}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {pending && pendingLabel ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
