"use client";

import { History, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { formatLegalDateTime } from "@/lib/dates";
import { internalAppHref } from "@/lib/safe-href";
import { getStoredContext } from "@/lib/session";

const AUTOSAVE_PREFIX = "caseops.autosave.v1:";
const AUTOSAVE_DEBOUNCE_MS = 400;

export type StoredAutosaveEnvelope<T> = {
  savedAt: string;
  value: T;
};

function buildAutosaveStorageKey(storageKey: string): string | null {
  if (
    !storageKey ||
    typeof window === "undefined" ||
    typeof window.localStorage === "undefined"
  ) {
    return null;
  }
  const ctx = getStoredContext();
  if (!ctx?.company?.id || !ctx?.user?.id) {
    return null;
  }
  return `${AUTOSAVE_PREFIX}${ctx.company.id}:${ctx.user.id}:${storageKey}`;
}

function readStoredEnvelope<T>(fullKey: string | null): StoredAutosaveEnvelope<T> | null {
  if (!fullKey) return null;
  try {
    const raw = window.localStorage.getItem(fullKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAutosaveEnvelope<T>>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.savedAt !== "string" ||
      !("value" in parsed)
    ) {
      return null;
    }
    return {
      savedAt: parsed.savedAt,
      value: parsed.value as T,
    };
  } catch {
    return null;
  }
}

export type UseUnsavedChangesGuardOptions<T> = {
  /** Logical record/form identifier (scoped automatically by companyId:userId). */
  storageKey: string;
  /** True while the user has unsaved edits relative to the persisted baseline. */
  isDirty: boolean;
  /** Current serializable draft state to autosave while `isDirty` is true. */
  value: T;
  /** Optional predicate suppressing restore banner when the stored draft equals the server baseline. */
  equalsBaseline?: (candidate: T) => boolean;
  /** Called when the user explicitly clicks "Restore draft" on the opt-in banner. */
  onRestore?: (restoredValue: T) => void;
  /** Optional navigation handler (defaults to `window.location.assign` for safe internal paths). */
  onNavigate?: (href: string) => void;
};

export type UnsavedChangesGuardResult<T> = {
  restorableDraft: StoredAutosaveEnvelope<T> | null;
  restoreSavedDraft: () => void;
  discardSavedDraft: () => void;
  clearSavedDraft: () => void;
  pendingHref: string | null;
  cancelPendingNavigation: () => void;
  confirmPendingNavigation: () => Promise<void>;
};

export function useUnsavedChangesGuard<T>({
  storageKey,
  isDirty,
  value,
  equalsBaseline,
  onRestore,
  onNavigate,
}: UseUnsavedChangesGuardOptions<T>): UnsavedChangesGuardResult<T> {
  const fullKey = useMemo(() => buildAutosaveStorageKey(storageKey), [storageKey]);
  const equalsBaselineRef = useRef(equalsBaseline);
  equalsBaselineRef.current = equalsBaseline;
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  const [restorableDraft, setRestorableDraft] =
    useState<StoredAutosaveEnvelope<T> | null>(null);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  // Read any prior unsaved draft on mount / storageKey change without overwriting live inputs.
  useEffect(() => {
    const existing = readStoredEnvelope<T>(fullKey);
    if (!existing) {
      setRestorableDraft(null);
      return;
    }
    if (equalsBaselineRef.current?.(existing.value)) {
      try {
        if (fullKey) window.localStorage.removeItem(fullKey);
      } catch {
        // Ignore storage errors.
      }
      setRestorableDraft(null);
      return;
    }
    setRestorableDraft(existing);
  }, [fullKey]);

  // Debounced autosave while dirty; never clobbers a prior restorable draft while clean.
  useEffect(() => {
    if (!isDirty || !fullKey) return undefined;
    const timer = window.setTimeout(() => {
      try {
        const envelope: StoredAutosaveEnvelope<T> = {
          savedAt: new Date().toISOString(),
          value,
        };
        window.localStorage.setItem(fullKey, JSON.stringify(envelope));
      } catch {
        // Ignore storage quota errors.
      }
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [fullKey, isDirty, value]);

  // Browser tab close / hard refresh warning while dirty.
  useEffect(() => {
    if (!isDirty || typeof window === "undefined") return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  // In-app same-origin anchor click guard while dirty.
  useEffect(() => {
    if (!isDirty || typeof document === "undefined") return undefined;
    const handleDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (
        anchor.target === "_blank" ||
        anchor.hasAttribute("download") ||
        anchor.dataset.bypassUnsavedGuard === "true"
      ) {
        return;
      }
      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#")) return;
      let resolved: URL;
      try {
        resolved = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (resolved.origin !== window.location.origin) return;
      const nextRelative = `${resolved.pathname}${resolved.search}${resolved.hash}`;
      const currentNoHash = `${window.location.pathname}${window.location.search}`;
      const nextNoHash = `${resolved.pathname}${resolved.search}`;
      if (nextNoHash === currentNoHash) return;

      const safeNext = internalAppHref(nextRelative);
      if (!safeNext) return;

      event.preventDefault();
      event.stopPropagation();
      setPendingHref(safeNext);
    };

    document.addEventListener("click", handleDocumentClick, true);
    return () => document.removeEventListener("click", handleDocumentClick, true);
  }, [isDirty]);

  const clearSavedDraft = useCallback(() => {
    if (fullKey) {
      try {
        window.localStorage.removeItem(fullKey);
      } catch {
        // Ignore storage errors.
      }
    }
    setRestorableDraft(null);
  }, [fullKey]);

  const discardSavedDraft = useCallback(() => {
    clearSavedDraft();
  }, [clearSavedDraft]);

  const restoreSavedDraft = useCallback(() => {
    if (!restorableDraft) return;
    onRestoreRef.current?.(restorableDraft.value);
    setRestorableDraft(null);
  }, [restorableDraft]);

  const cancelPendingNavigation = useCallback(() => {
    setPendingHref(null);
  }, []);

  const confirmPendingNavigation = useCallback(async () => {
    const destination = pendingHref;
    setPendingHref(null);
    if (!destination) return;
    const safeDestination = internalAppHref(destination);
    if (!safeDestination) return;
    if (onNavigateRef.current) {
      onNavigateRef.current(safeDestination);
    } else if (typeof window !== "undefined") {
      window.location.assign(safeDestination);
    }
  }, [pendingHref]);

  return {
    restorableDraft,
    restoreSavedDraft,
    discardSavedDraft,
    clearSavedDraft,
    pendingHref,
    cancelPendingNavigation,
    confirmPendingNavigation,
  };
}

export function UnsavedDraftBanner({
  savedAt,
  label = "An unsaved local draft from an earlier session is available.",
  onRestore,
  onDiscard,
}: {
  savedAt: string;
  label?: string;
  onRestore: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="status"
      data-testid="unsaved-draft-restore-banner"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--color-ink)]"
    >
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 shrink-0 text-[var(--color-warn-text)]" aria-hidden />
        <span>
          {label}{" "}
          <span className="text-[var(--color-mute)]">
            (Saved {formatLegalDateTime(savedAt)})
          </span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onRestore}
          data-testid="unsaved-draft-restore-button"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restore draft
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onDiscard}
          data-testid="unsaved-draft-discard-button"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden /> Discard
        </Button>
      </div>
    </div>
  );
}

export function UnsavedNavigationDialog({
  open,
  onCancel,
  onConfirmLeave,
  recordLabel = "your current edits",
}: {
  open: boolean;
  onCancel: () => void;
  onConfirmLeave: () => Promise<void>;
  recordLabel?: string;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
      title="Leave without saving changes?"
      description={`You have unsaved changes in ${recordLabel}. Leaving now will leave the server record unchanged, though any autosaved local copy remains recoverable until you discard it or sign out.`}
      confirmLabel="Leave without saving"
      cancelLabel="Stay on page"
      errorFallback="Could not leave this page."
      testId="unsaved-navigation-confirm-dialog"
      onConfirm={onConfirmLeave}
    />
  );
}
