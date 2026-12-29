"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import { completeMfaStepUp } from "@/lib/api/endpoints";

export function isMfaStepUpRequiredError(err: unknown): boolean {
  if (!isApiErrorShape(err) || err.status !== 403) return false;
  return /mfa step-up/i.test(err.detail) || /step_up/i.test(err.problemType ?? "");
}

export type BillingStepUpModalProps = {
  open: boolean;
  purpose: string;
  promptDetail?: string | null;
  onVerified: () => Promise<void> | void;
  onClose: () => void;
};

export function BillingStepUpModal({
  open,
  purpose,
  promptDetail,
  onVerified,
  onClose,
}: BillingStepUpModalProps) {
  const [code, setCode] = useState("");
  const [method, setMethod] = useState<"totp" | "recovery_code">("totp");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCode("");
      setMethod("totp");
      setError(null);
    }
  }, [open]);

  function handleOpenChange(next: boolean) {
    if (!next && !submitting) {
      setCode("");
      setMethod("totp");
      setError(null);
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await completeMfaStepUp({ code: trimmed, purpose, method });
    } catch (err) {
      setSubmitting(false);
      setError(
        apiErrorMessage(err, "Could not verify MFA code. Check your code and try again."),
      );
      return;
    }
    setCode("");
    setMethod("totp");
    setSubmitting(false);
    await onVerified();
  }

  const isRecovery = method === "recovery_code";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        role="dialog"
        aria-modal="true"
        data-testid="billing-step-up-modal"
        className="sm:max-w-md"
        onEscapeKeyDown={(event) => {
          if (submitting) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (submitting) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <ShieldCheck className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
            Verify MFA to continue
          </DialogTitle>
          <DialogDescription>
            {promptDetail ||
              "Enter your 6-digit authenticator code to authorize this billing or finance action."}
          </DialogDescription>
        </DialogHeader>

        <form className="flex flex-col gap-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="billing-step-up-code">
              {isRecovery ? "Recovery code" : "Authenticator code (6 digits)"}
            </Label>
            <Input
              id="billing-step-up-code"
              data-testid="billing-step-up-code-input"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode={isRecovery ? "text" : "numeric"}
              autoComplete={isRecovery ? "off" : "one-time-code"}
              placeholder={isRecovery ? "XXXX-XXXX" : "123456"}
              maxLength={isRecovery ? 64 : 12}
              disabled={submitting}
            />
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="billing-step-up-method-toggle"
                disabled={submitting}
                onClick={() => {
                  setMethod(isRecovery ? "totp" : "recovery_code");
                  setCode("");
                  setError(null);
                }}
              >
                {isRecovery ? "Use authenticator code" : "Use a recovery code"}
              </Button>
            </div>
          </div>

          {error ? (
            <p
              role="alert"
              data-testid="billing-step-up-error"
              className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-sm text-[var(--color-danger-text)]"
            >
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="billing-step-up-cancel"
              disabled={submitting}
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              data-testid="billing-step-up-submit"
              disabled={submitting || !code.trim()}
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Verify &amp; Continue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function useBillingStepUp(purpose = "billing_export") {
  const [open, setOpen] = useState(false);
  const [promptDetail, setPromptDetail] = useState<string | null>(null);
  const pendingRetryRef = useRef<(() => Promise<void> | void) | null>(null);

  const handleClose = useCallback(() => {
    pendingRetryRef.current = null;
    setOpen(false);
    setPromptDetail(null);
  }, []);

  const handleVerified = useCallback(async () => {
    const retry = pendingRetryRef.current;
    pendingRetryRef.current = null;
    setOpen(false);
    setPromptDetail(null);
    if (retry) {
      await retry();
    }
  }, []);

  const handleStepUpError = useCallback(
    (err: unknown, retry: () => Promise<void> | void): boolean => {
      if (!isMfaStepUpRequiredError(err)) return false;
      pendingRetryRef.current = retry;
      setPromptDetail(isApiErrorShape(err) ? err.detail : null);
      setOpen(true);
      return true;
    },
    [],
  );

  const runWithStepUp = useCallback(
    async <T,>(
      action: () => Promise<T>,
      onRetryError?: (err: unknown) => void,
    ): Promise<T | undefined> => {
      try {
        return await action();
      } catch (err) {
        if (!isMfaStepUpRequiredError(err)) {
          throw err;
        }
        pendingRetryRef.current = async () => {
          try {
            await action();
          } catch (retryErr) {
            onRetryError?.(retryErr);
          }
        };
        setPromptDetail(isApiErrorShape(err) ? err.detail : null);
        setOpen(true);
        return undefined;
      }
    },
    [],
  );

  const modalProps: BillingStepUpModalProps = useMemo(
    () => ({
      open,
      purpose,
      promptDetail,
      onVerified: handleVerified,
      onClose: handleClose,
    }),
    [open, purpose, promptDetail, handleVerified, handleClose],
  );

  return {
    open,
    runWithStepUp,
    handleStepUpError,
    modalProps,
  };
}
