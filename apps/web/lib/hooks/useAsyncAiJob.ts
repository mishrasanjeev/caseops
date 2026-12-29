"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  asyncJobToError,
  cancelAsyncAiJob,
  getAsyncAiJob,
  listAsyncAiJobs,
  type AsyncAiJobKind,
  type AsyncAiJobRecord,
} from "@/lib/api/ai-jobs";
import { classifyAsyncError, type AsyncErrorKind } from "@/lib/api/config";

export type AsyncJobBannerError = {
  kind: AsyncErrorKind;
  httpStatus: number | null;
  problemType: string | null;
  message: string;
  jobId: string | null;
  resourceId: string | null;
};

export type UseAsyncAiJobOptions<TResult = Record<string, unknown>> = {
  kind: AsyncAiJobKind;
  matterId?: string | null;
  resourceId?: string | null;
  enabled?: boolean;
  autoResume?: boolean;
  pollIntervalMs?: number;
  onCompleted?: (result: TResult, job: AsyncAiJobRecord) => void | Promise<void>;
  onFailed?: (error: AsyncJobBannerError, job: AsyncAiJobRecord | null) => void;
  onCancelled?: (job: AsyncAiJobRecord) => void;
};

const MAX_TRANSIENT_POLL_ERRORS = 5;

function computeElapsedSeconds(createdAt: string | null | undefined): number {
  if (!createdAt) return 0;
  const parsed = Date.parse(createdAt);
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.floor((Date.now() - parsed) / 1000));
}

export function useAsyncAiJob<TResult = Record<string, unknown>>(
  options: UseAsyncAiJobOptions<TResult>,
) {
  const {
    kind,
    matterId = null,
    resourceId = null,
    enabled = true,
    autoResume = true,
    pollIntervalMs = 2_000,
    onCompleted,
    onFailed,
    onCancelled,
  } = options;

  const [job, setJob] = useState<AsyncAiJobRecord | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [pollErrorCount, setPollErrorCount] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [lastError, setLastError] = useState<AsyncJobBannerError | null>(null);

  const callbacksRef = useRef({ onCompleted, onFailed, onCancelled });
  callbacksRef.current = { onCompleted, onFailed, onCancelled };
  const settledIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isActive =
    isStarting ||
    (job !== null && (job.status === "queued" || job.status === "running"));

  // Auto-resume any in-flight matching job on mount / context switch.
  useEffect(() => {
    setJob(null);
    setLastError(null);
    setElapsedSeconds(0);
    if (!enabled || !autoResume) return;
    let cancelled = false;
    const controller = new AbortController();

    listAsyncAiJobs({
      matterId,
      kind,
      resourceId,
      activeOnly: true,
      limit: 5,
      signal: controller.signal,
    })
      .then((res) => {
        if (cancelled || !mountedRef.current) return;
        const active = res.jobs.find(
          (row) => row.status === "queued" || row.status === "running",
        );
        if (active) {
          setJob((prev) => (prev && prev.id === active.id ? prev : active));
          setElapsedSeconds(computeElapsedSeconds(active.created_at));
        }
      })
      .catch(() => {
        // Non-blocking background resume check — ignore transient offline failures.
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, autoResume, matterId, kind, resourceId]);

  // Elapsed timer while a job is queued or running.
  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) {
      return;
    }
    setElapsedSeconds(computeElapsedSeconds(job.created_at));
    const interval = window.setInterval(() => {
      setElapsedSeconds(computeElapsedSeconds(job.created_at));
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [job]);

  const handleTerminal = useCallback(async (terminalJob: AsyncAiJobRecord) => {
    if (settledIdsRef.current.has(terminalJob.id)) return;
    settledIdsRef.current.add(terminalJob.id);

    if (terminalJob.status === "completed") {
      setLastError(null);
      await callbacksRef.current.onCompleted?.(
        (terminalJob.result ?? {}) as TResult,
        terminalJob,
      );
      return;
    }

    if (terminalJob.status === "cancelled") {
      callbacksRef.current.onCancelled?.(terminalJob);
      return;
    }

    const errObj = asyncJobToError(terminalJob);
    const classified = classifyAsyncError(
      errObj,
      terminalJob.error_detail || "The background task could not be completed.",
    );
    const bannerError: AsyncJobBannerError = {
      ...classified,
      jobId: terminalJob.id,
      resourceId: terminalJob.resource_id,
    };
    setLastError(bannerError);
    callbacksRef.current.onFailed?.(bannerError, terminalJob);
  }, []);

  // Poll strictly while queued or running.
  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) {
      return;
    }
    let cancelled = false;
    let consecutiveErrors = 0;
    let timerId: number | null = null;
    const jobId = job.id;

    const pollOnce = async () => {
      if (cancelled || !mountedRef.current) return;
      try {
        const updated = await getAsyncAiJob(jobId);
        if (cancelled || !mountedRef.current) return;
        consecutiveErrors = 0;
        setPollErrorCount(0);
        setJob(updated);
        if (updated.status === "queued" || updated.status === "running") {
          timerId = window.setTimeout(pollOnce, pollIntervalMs);
        } else {
          await handleTerminal(updated);
        }
      } catch (err) {
        if (cancelled || !mountedRef.current) return;
        consecutiveErrors += 1;
        setPollErrorCount(consecutiveErrors);
        if (consecutiveErrors < MAX_TRANSIENT_POLL_ERRORS) {
          timerId = window.setTimeout(pollOnce, Math.min(pollIntervalMs * 2, 6_000));
        } else {
          const classified = classifyAsyncError(
            err,
            "Lost connection while checking task progress. Refresh the page to check whether it finished.",
          );
          const bannerError: AsyncJobBannerError = {
            ...classified,
            jobId,
            resourceId: job.resource_id,
          };
          setLastError(bannerError);
          setJob(null);
          callbacksRef.current.onFailed?.(bannerError, null);
        }
      }
    };

    timerId = window.setTimeout(pollOnce, pollIntervalMs);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [job?.id, job?.status, job?.resource_id, pollIntervalMs, handleTerminal]);

  const start = useCallback(
    async (
      enqueueFn: () => Promise<AsyncAiJobRecord>,
      meta?: { resourceId?: string | null },
    ): Promise<AsyncAiJobRecord | null> => {
      setIsStarting(true);
      setLastError(null);
      setPollErrorCount(0);
      try {
        const created = await enqueueFn();
        if (!mountedRef.current) return created;
        setJob(created);
        setElapsedSeconds(computeElapsedSeconds(created.created_at));
        if (created.status !== "queued" && created.status !== "running") {
          await handleTerminal(created);
        }
        return created;
      } catch (err) {
        if (!mountedRef.current) return null;
        const classified = classifyAsyncError(
          err,
          "Could not start the background task.",
        );
        const bannerError: AsyncJobBannerError = {
          ...classified,
          jobId: null,
          resourceId: meta?.resourceId ?? resourceId,
        };
        setLastError(bannerError);
        callbacksRef.current.onFailed?.(bannerError, null);
        return null;
      } finally {
        if (mountedRef.current) {
          setIsStarting(false);
        }
      }
    },
    [handleTerminal, resourceId],
  );

  const cancel = useCallback(async () => {
    if (!job || (job.status !== "queued" && job.status !== "running")) return;
    setIsCancelling(true);
    try {
      const updated = await cancelAsyncAiJob(job.id);
      if (!mountedRef.current) return;
      setJob(updated);
      if (updated.status !== "queued" && updated.status !== "running") {
        await handleTerminal(updated);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const classified = classifyAsyncError(err, "Could not cancel the running task.");
      setLastError({
        ...classified,
        jobId: job.id,
        resourceId: job.resource_id,
      });
    } finally {
      if (mountedRef.current) setIsCancelling(false);
    }
  }, [job, handleTerminal]);

  const clearError = useCallback(() => {
    setLastError(null);
  }, []);

  const reset = useCallback(() => {
    setJob(null);
    setLastError(null);
    setPollErrorCount(0);
    setElapsedSeconds(0);
  }, []);

  return {
    job,
    isStarting,
    isActive,
    isCancelling,
    elapsedSeconds,
    pollErrorCount,
    lastError,
    start,
    cancel,
    clearError,
    setLastError,
    reset,
  };
}
