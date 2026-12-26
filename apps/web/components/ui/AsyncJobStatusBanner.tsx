"use client";

import { AlertTriangle, Loader2, RefreshCw, X, XCircle } from "lucide-react";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import type { AsyncAiJobRecord } from "@/lib/api/ai-jobs";
import type { AsyncJobBannerError } from "@/lib/hooks/useAsyncAiJob";

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins}m ${rem}s`;
}

export function asyncErrorHeadline(
  actionLabel: string,
  error: Pick<AsyncJobBannerError, "kind" | "problemType">,
): string {
  if (error.kind === "quota" || error.problemType === "llm_quota_exhausted") {
    return `${actionLabel} is temporarily unavailable`;
  }
  if (error.kind === "timeout") {
    return `${actionLabel} took longer than expected`;
  }
  if (error.kind === "grounding") {
    return `${actionLabel} needs more grounding`;
  }
  if (error.kind === "provider") {
    return `${actionLabel} could not reach the AI service`;
  }
  if (error.kind === "conflict") {
    return `${actionLabel} cannot run right now`;
  }
  if (error.kind === "cancelled") {
    return `${actionLabel} was cancelled`;
  }
  return `${actionLabel} could not be completed`;
}

export type AsyncJobStatusBannerProps = {
  actionLabel: string;
  job: AsyncAiJobRecord | null;
  isActive: boolean;
  isCancelling?: boolean;
  elapsedSeconds?: number;
  pollErrorCount?: number;
  error: AsyncJobBannerError | null;
  onCancel?: () => void;
  onRetry?: () => void;
  onRefresh?: () => void;
  onDismiss?: () => void;
  progressTestId?: string;
  errorTestId?: string;
  retryTestId?: string;
  dismissTestId?: string;
  cancelTestId?: string;
};

export function AsyncJobStatusBanner({
  actionLabel,
  job,
  isActive,
  isCancelling = false,
  elapsedSeconds = 0,
  pollErrorCount = 0,
  error,
  onCancel,
  onRetry,
  onRefresh,
  onDismiss,
  progressTestId = "async-job-progress",
  errorTestId = "async-job-error",
  retryTestId = "async-job-retry",
  dismissTestId = "async-job-dismiss",
  cancelTestId = "async-job-cancel",
}: AsyncJobStatusBannerProps) {
  if (isActive) {
    const pct = Math.min(100, Math.max(5, job?.progress_pct ?? 8));
    const stageText =
      job?.stage_label ||
      (job?.status === "queued"
        ? "Queued for background processing…"
        : `Running ${actionLabel.toLowerCase()}…`);

    return (
      <div
        role="status"
        aria-live="polite"
        data-testid={progressTestId}
        className="flex flex-col gap-2.5 rounded-lg border border-[var(--color-brand-200)] bg-[var(--color-brand-50)]/60 p-4 text-sm text-[var(--color-ink)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <Loader2
              className="h-4 w-4 shrink-0 animate-spin text-[var(--color-brand-700)]"
              aria-hidden
            />
            <span>{stageText}</span>
          </div>
          <div className="flex items-center gap-3 text-xs text-[var(--color-mute)]">
            <span className="tabular-nums">{pct}%</span>
            {elapsedSeconds > 0 ? (
              <span className="tabular-nums">{formatElapsed(elapsedSeconds)} elapsed</span>
            ) : null}
            {onCancel && job ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isCancelling}
                onClick={onCancel}
                data-testid={cancelTestId}
                className="h-7 px-2 text-xs"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                {isCancelling ? "Cancelling…" : "Cancel"}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-brand-100)]">
          <div
            className="h-full rounded-full bg-[var(--color-brand-600)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-xs text-[var(--color-mute)]">
          {pollErrorCount > 0
            ? "Connection hiccup while checking progress — reconnecting automatically…"
            : "Running reliably in the background. You can refresh or switch tabs without losing progress."}
        </p>
      </div>
    );
  }

  if (!error) return null;

  const isTimeout = error.kind === "timeout";
  const Icon = isTimeout ? AlertTriangle : XCircle;

  return (
    <Card className="border-[var(--color-line)]" data-testid={errorTestId}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base text-[var(--color-warning-900)]">
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          {asyncErrorHeadline(actionLabel, error)}
        </CardTitle>
        <CardDescription className="text-[var(--color-warning-800)]">
          {error.message}
          {isTimeout
            ? " Check the saved results below or refresh before retrying — the server may have completed saving just after the connection expired."
            : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2">
        {onRetry ? (
          <Button
            type="button"
            size="sm"
            data-testid={retryTestId}
            onClick={onRetry}
          >
            Try again
          </Button>
        ) : null}
        {isTimeout && onRefresh ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRefresh}
            data-testid="async-job-refresh-results"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh saved results
          </Button>
        ) : null}
        {onDismiss ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onDismiss}
            data-testid={dismissTestId}
          >
            Dismiss
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
