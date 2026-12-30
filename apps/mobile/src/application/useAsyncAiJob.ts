import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  asyncJobToMobileError,
  isActiveAsyncAiJob,
  type AsyncAiJobKind,
  type AsyncAiJobRecord,
  type AsyncAiJobsRepository,
} from "../domain/ai-jobs";

const MAX_POLL_BACKOFF_MS = 15_000;
const TERMINAL_POLL_STATUSES = new Set([401, 403, 404, 422]);

function isTerminalPollError(err: unknown): boolean {
  if (!err || typeof err !== "object" || !("status" in err)) return false;
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" && TERMINAL_POLL_STATUSES.has(status);
}

function nextPollDelayMs(baseMs: number, consecutiveErrors: number): number {
  const safeBase = Math.max(10, baseMs);
  if (consecutiveErrors <= 0) return safeBase;
  const multiplier = Math.min(8, 2 ** Math.min(consecutiveErrors - 1, 3));
  return Math.min(MAX_POLL_BACKOFF_MS, safeBase * multiplier);
}

export type UseMobileAsyncAiJobOptions = {
  repo?: AsyncAiJobsRepository;
  autoResume?: {
    matterId?: string;
    kind?: AsyncAiJobKind;
    resourceId?: string;
    enabled?: boolean;
  };
  pollIntervalMs?: number;
  maxConsecutivePollErrors?: number;
  onCompleted?: (job: AsyncAiJobRecord) => void | Promise<void>;
  onFailed?: (job: AsyncAiJobRecord) => void | Promise<void>;
};

export type UseMobileAsyncAiJobState = {
  job: AsyncAiJobRecord | null;
  submitting: boolean;
  cancelling: boolean;
  isActive: boolean;
  elapsedSeconds: number;
  error: unknown;
  pollWarning: string | null;
  start: (
    enqueue: (repo: AsyncAiJobsRepository) => Promise<AsyncAiJobRecord>,
  ) => Promise<AsyncAiJobRecord | null>;
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
  reset: () => void;
};

function computeElapsedSeconds(job: AsyncAiJobRecord | null): number {
  if (!job) return 0;
  const anchor = job.started_at || job.created_at;
  const parsed = Date.parse(anchor);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((Date.now() - parsed) / 1000));
}

export function useMobileAsyncAiJob(
  options: UseMobileAsyncAiJobOptions = {},
): UseMobileAsyncAiJobState {
  const {
    repo,
    autoResume,
    pollIntervalMs = 2500,
    maxConsecutivePollErrors = 5,
    onCompleted,
    onFailed,
  } = options;

  const [job, setJob] = useState<AsyncAiJobRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [pollWarning, setPollWarning] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const repoRef = useRef(repo);
  repoRef.current = repo;
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;
  const notifiedTerminalIdRef = useRef<string | null>(null);
  const consecutivePollErrorsRef = useRef(0);
  const mountedRef = useRef(true);
  const scopeEpochRef = useRef(0);
  const startBusyRef = useRef(false);
  const cancelBusyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleTerminal = useCallback((next: AsyncAiJobRecord) => {
    if (notifiedTerminalIdRef.current === next.id) return;
    notifiedTerminalIdRef.current = next.id;
    if (next.status === "completed") {
      setError(null);
      setPollWarning(null);
      void Promise.resolve(onCompletedRef.current?.(next)).catch(() => {});
    } else if (next.status === "failed") {
      setError(asyncJobToMobileError(next));
      setPollWarning(null);
      void Promise.resolve(onFailedRef.current?.(next)).catch(() => {});
    } else if (next.status === "cancelled") {
      setError(asyncJobToMobileError(next));
      setPollWarning(null);
    }
  }, []);

  // Auto-resume any active job on mount/scope change
  const resumeEnabled = Boolean(repo && autoResume && autoResume.enabled !== false);
  const resumeMatterId = autoResume?.matterId;
  const resumeKind = autoResume?.kind;
  const resumeResourceId = autoResume?.resourceId;

  useEffect(() => {
    scopeEpochRef.current += 1;
    const epoch = scopeEpochRef.current;
    startBusyRef.current = false;
    cancelBusyRef.current = false;
    setSubmitting(false);
    setCancelling(false);
    setJob(null);
    setError(null);
    setPollWarning(null);
    setElapsedSeconds(0);
    notifiedTerminalIdRef.current = null;
    consecutivePollErrorsRef.current = 0;
    if (!resumeEnabled || !repoRef.current) return;
    const ctrl = new AbortController();
    void repoRef.current
      .listJobs(
        {
          matterId: resumeMatterId,
          kind: resumeKind,
          resourceId: resumeResourceId,
          activeOnly: true,
          limit: 5,
        },
        ctrl.signal,
      )
      .then((res) => {
        if (
          !mountedRef.current ||
          ctrl.signal.aborted ||
          scopeEpochRef.current !== epoch
        ) {
          return;
        }
        const firstActive = res.jobs.find((row) => isActiveAsyncAiJob(row));
        if (firstActive) {
          setJob((prev) => (prev && isActiveAsyncAiJob(prev) ? prev : firstActive));
        }
      })
      .catch(() => {
        // Best-effort resume; never interrupt primary screen load.
      });
    return () => ctrl.abort();
  }, [resumeEnabled, resumeMatterId, resumeKind, resumeResourceId]);

  const active = isActiveAsyncAiJob(job);
  const activeJobId = active && job ? job.id : null;

  // Server-anchored elapsed timer while active
  useEffect(() => {
    if (!active || !job) {
      setElapsedSeconds(0);
      return;
    }
    setElapsedSeconds(computeElapsedSeconds(job));
    const timer = setInterval(() => {
      if (mountedRef.current) {
        setElapsedSeconds(computeElapsedSeconds(job));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [active, job]);

  // Resilient polling while queued or running with stepped backoff and AppState resume
  useEffect(() => {
    if (!activeJobId || !repoRef.current) return;
    let alive = true;
    const epoch = scopeEpochRef.current;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let pendingResumeRefresh = false;

    const scheduleNext = (delayMs: number) => {
      if (!alive || ctrl.signal.aborted || scopeEpochRef.current !== epoch) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (
        !alive ||
        !repoRef.current ||
        ctrl.signal.aborted ||
        scopeEpochRef.current !== epoch
      ) {
        return;
      }
      if (inFlight) {
        pendingResumeRefresh = true;
        return;
      }
      inFlight = true;
      let shouldReschedule = true;
      let delayMs = pollIntervalMs;
      try {
        const fresh = await repoRef.current.getJob(activeJobId, ctrl.signal);
        if (!alive || ctrl.signal.aborted || scopeEpochRef.current !== epoch) {
          shouldReschedule = false;
          return;
        }
        consecutivePollErrorsRef.current = 0;
        setPollWarning(null);
        setJob(fresh);
        if (!isActiveAsyncAiJob(fresh)) {
          shouldReschedule = false;
          handleTerminal(fresh);
          return;
        }
        delayMs = pollIntervalMs;
      } catch (err) {
        if (!alive || ctrl.signal.aborted || scopeEpochRef.current !== epoch) {
          shouldReschedule = false;
          return;
        }
        if (isTerminalPollError(err)) {
          shouldReschedule = false;
          setPollWarning(null);
          setJob(null);
          setError(err);
          return;
        }
        consecutivePollErrorsRef.current += 1;
        if (consecutivePollErrorsRef.current >= maxConsecutivePollErrors) {
          setPollWarning(
            (prev) =>
              prev ||
              "Temporary connection hiccup while checking progress. Retrying automatically — tap Check status to refresh now.",
          );
        }
        delayMs = nextPollDelayMs(
          pollIntervalMs,
          consecutivePollErrorsRef.current,
        );
      } finally {
        inFlight = false;
      }

      if (
        !alive ||
        ctrl.signal.aborted ||
        !shouldReschedule ||
        scopeEpochRef.current !== epoch
      ) {
        return;
      }
      if (pendingResumeRefresh) {
        pendingResumeRefresh = false;
        void tick();
      } else {
        scheduleNext(delayMs);
      }
    };

    scheduleNext(pollIntervalMs);

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (
        nextState === "active" &&
        alive &&
        !ctrl.signal.aborted &&
        scopeEpochRef.current === epoch
      ) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        void tick();
      }
    });

    return () => {
      alive = false;
      ctrl.abort();
      if (timer) clearTimeout(timer);
      appStateSub.remove();
    };
  }, [activeJobId, pollIntervalMs, maxConsecutivePollErrors, handleTerminal]);

  const start = useCallback(
    async (
      enqueue: (r: AsyncAiJobsRepository) => Promise<AsyncAiJobRecord>,
    ): Promise<AsyncAiJobRecord | null> => {
      if (!repoRef.current || startBusyRef.current) return null;
      startBusyRef.current = true;
      const epoch = scopeEpochRef.current;
      setSubmitting(true);
      setError(null);
      setPollWarning(null);
      consecutivePollErrorsRef.current = 0;
      try {
        const created = await enqueue(repoRef.current);
        if (!mountedRef.current || scopeEpochRef.current !== epoch) return null;
        notifiedTerminalIdRef.current = null;
        setJob(created);
        if (!isActiveAsyncAiJob(created)) {
          handleTerminal(created);
        }
        return created;
      } catch (err) {
        if (mountedRef.current && scopeEpochRef.current === epoch) {
          setError(err);
        }
        return null;
      } finally {
        if (scopeEpochRef.current === epoch) {
          startBusyRef.current = false;
          if (mountedRef.current) {
            setSubmitting(false);
          }
        }
      }
    },
    [handleTerminal],
  );

  const cancel = useCallback(async () => {
    if (
      !repoRef.current ||
      !job ||
      !isActiveAsyncAiJob(job) ||
      cancelling ||
      cancelBusyRef.current
    ) {
      return;
    }
    cancelBusyRef.current = true;
    const epoch = scopeEpochRef.current;
    setCancelling(true);
    try {
      const updated = await repoRef.current.cancelJob(job.id);
      if (!mountedRef.current || scopeEpochRef.current !== epoch) return;
      setJob(updated);
      if (!isActiveAsyncAiJob(updated)) {
        handleTerminal(updated);
      }
    } catch (err) {
      if (mountedRef.current && scopeEpochRef.current === epoch) {
        setPollWarning(
          err instanceof Error && err.message
            ? err.message
            : "Could not cancel job right now. Tap Check status to verify.",
        );
      }
    } finally {
      if (scopeEpochRef.current === epoch) {
        cancelBusyRef.current = false;
        if (mountedRef.current) {
          setCancelling(false);
        }
      }
    }
  }, [job, cancelling, handleTerminal]);

  const refresh = useCallback(async () => {
    if (!repoRef.current || !job) return;
    const epoch = scopeEpochRef.current;
    try {
      const fresh = await repoRef.current.getJob(job.id);
      if (!mountedRef.current || scopeEpochRef.current !== epoch) return;
      consecutivePollErrorsRef.current = 0;
      setPollWarning(null);
      setJob(fresh);
      if (!isActiveAsyncAiJob(fresh)) {
        handleTerminal(fresh);
      }
    } catch (err) {
      if (!mountedRef.current || scopeEpochRef.current !== epoch) return;
      if (isTerminalPollError(err)) {
        setPollWarning(null);
        setJob(null);
        setError(err);
      } else {
        setPollWarning(
          err instanceof Error && err.message
            ? err.message
            : "Still unable to reach the server. Try again shortly.",
        );
      }
    }
  }, [job, handleTerminal]);

  const reset = useCallback(() => {
    scopeEpochRef.current += 1;
    startBusyRef.current = false;
    cancelBusyRef.current = false;
    setSubmitting(false);
    setCancelling(false);
    setJob(null);
    setError(null);
    setPollWarning(null);
    setElapsedSeconds(0);
    consecutivePollErrorsRef.current = 0;
    notifiedTerminalIdRef.current = null;
  }, []);

  return {
    job,
    submitting,
    cancelling,
    isActive: active,
    elapsedSeconds,
    error,
    pollWarning,
    start,
    cancel,
    refresh,
    reset,
  };
}
