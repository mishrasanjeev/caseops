import { useCallback, useEffect, useRef, useState } from "react";
import { readFailure } from "../domain/repository";
import type { ReadFailure } from "../domain/repository";
export type ResourceCacheAdapter<T> = {
  readMemory?: () => { data: T; savedAt: number } | null;
  readDisk?: () => Promise<{ data: T; savedAt: number } | null>;
  write?: (data: T) => Promise<void> | void;
  evict?: () => Promise<void> | void;
  validate?: (raw: unknown) => T;
};

export type UseResourceOptions<T> = {
  cache?: ResourceCacheAdapter<T> | null;
};

export type Resource<T> =
  | { state: "loading" }
  | {
      state: "ready";
      data: T;
      stale?: boolean;
      syncedAt?: number;
      refreshing?: boolean;
      offlineMessage?: string;
    }
  | { state: "error"; error: ReadFailure };

function resolveCacheAdapter<T>(
  cacheOrOptions?: ResourceCacheAdapter<T> | UseResourceOptions<T> | null,
): ResourceCacheAdapter<T> | null {
  if (!cacheOrOptions || typeof cacheOrOptions !== "object") return null;
  if ("cache" in cacheOrOptions) return cacheOrOptions.cache ?? null;
  return cacheOrOptions as ResourceCacheAdapter<T>;
}

function rawErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const row = error as Record<string, unknown>;
  if (typeof row.status === "number") return row.status;
  if (typeof row.statusCode === "number") return row.statusCode;
  return null;
}

function rawErrorTimedOut(error: unknown): boolean {
  if (error && typeof error === "object") {
    const row = error as Record<string, unknown>;
    if (row.timedOut === true || row.code === "request_timeout") return true;
  }
  return error instanceof Error && error.name === "TimeoutError";
}

function isRetryableReadFailure(error: unknown, failure: ReadFailure): boolean {
  const failureRetryable = (failure as { retryable?: unknown }).retryable;
  if (failureRetryable === false) return false;
  if (failureRetryable === true) return true;
  if (
    error &&
    typeof error === "object" &&
    (error as { retryable?: unknown }).retryable === false
  ) {
    return false;
  }
  if (failure.kind === "restricted" || failure.kind === "contract") {
    return false;
  }
  if (failure.kind === "offline" || rawErrorTimedOut(error)) return true;
  const status = rawErrorStatus(error);
  return status !== null && (status >= 500 || status === 408 || status === 429);
}

function safeEvict<T>(cache: ResourceCacheAdapter<T> | null): void {
  if (!cache?.evict) return;
  try {
    void Promise.resolve(cache.evict()).catch(() => {});
  } catch {
    // Best-effort eviction must never break error handling.
  }
}

function readValidatedMemory<T>(
  cache: ResourceCacheAdapter<T> | null,
): { hit: { data: T; savedAt: number } | null; invalid: boolean } {
  if (!cache?.readMemory) return { hit: null, invalid: false };
  try {
    const hit = cache.readMemory();
    if (!hit) return { hit: null, invalid: false };
    if (cache.validate) {
      return {
        hit: { data: cache.validate(hit.data), savedAt: hit.savedAt },
        invalid: false,
      };
    }
    return { hit, invalid: false };
  } catch {
    return { hit: null, invalid: true };
  }
}

export function useResource<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  enabled = true,
  cacheOrOptions?: ResourceCacheAdapter<T> | UseResourceOptions<T> | null,
) {
  const cache = resolveCacheAdapter(cacheOrOptions);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    attempt: number;
    value: Resource<T>;
  }>({ key, attempt: -1, value: { state: "loading" } });
  const loader = useRef(load);
  loader.current = load;
  const cacheRef = useRef(cache);
  cacheRef.current = cache;

  useEffect(() => {
    if (!enabled) {
      setResult((prev) =>
        prev.attempt === -1 && prev.value.state === "loading"
          ? prev
          : { key, attempt: -1, value: { state: "loading" } },
      );
      return;
    }
    const controller = new AbortController();
    let current = true;
    const activeCache = cacheRef.current;
    const { hit: memoryHit, invalid: memoryInvalid } =
      readValidatedMemory(activeCache);
    if (memoryInvalid) {
      safeEvict(activeCache);
    }

    if (memoryHit) {
      setResult({
        key,
        attempt,
        value: {
          state: "ready",
          data: memoryHit.data,
          stale: false,
          syncedAt: memoryHit.savedAt,
          refreshing: true,
        },
      });
    } else {
      setResult({ key, attempt, value: { state: "loading" } });
    }

    loader.current(controller.signal).then(
      (data) => {
        if (!current) return;
        if (activeCache) {
          const syncedAt = Date.now();
          if (activeCache.write) {
            try {
              void Promise.resolve(activeCache.write(data)).catch(() => {});
            } catch {
              // Cache write is best-effort and must not fail a live response.
            }
          }
          setResult({
            key,
            attempt,
            value: {
              state: "ready",
              data,
              stale: false,
              syncedAt,
              refreshing: false,
            },
          });
        } else {
          setResult({ key, attempt, value: { state: "ready", data } });
        }
      },
      async (error) => {
        if (!current) return;
        const failure = readFailure(error);
        if (!activeCache) {
          setResult({
            key,
            attempt,
            value: { state: "error", error: failure },
          });
          return;
        }
        if (!isRetryableReadFailure(error, failure)) {
          safeEvict(activeCache);
          setResult({
            key,
            attempt,
            value: { state: "error", error: failure },
          });
          return;
        }

        let fallback: { data: T; savedAt: number } | null = memoryHit;
        if (!fallback && activeCache.readDisk) {
          try {
            const diskHit = await activeCache.readDisk();
            if (!current) return;
            if (diskHit) {
              fallback = activeCache.validate
                ? {
                    data: activeCache.validate(diskHit.data),
                    savedAt: diskHit.savedAt,
                  }
                : diskHit;
            }
          } catch {
            fallback = null;
            safeEvict(activeCache);
          }
        }
        if (!current) return;

        if (fallback) {
          setResult({
            key,
            attempt,
            value: {
              state: "ready",
              data: fallback.data,
              stale: true,
              syncedAt: fallback.savedAt,
              refreshing: false,
              offlineMessage: failure.message,
            },
          });
        } else {
          setResult({
            key,
            attempt,
            value: { state: "error", error: failure },
          });
        }
      },
    );

    return () => {
      current = false;
      controller.abort();
    };
  }, [key, attempt, enabled]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  let resource: Resource<T>;
  if (!enabled) {
    resource = { state: "loading" };
  } else if (result.key === key && result.attempt === attempt) {
    resource = result.value;
  } else {
    const { hit: memoryHit } = readValidatedMemory(cache);
    resource = memoryHit
      ? {
          state: "ready",
          data: memoryHit.data,
          stale: false,
          syncedAt: memoryHit.savedAt,
          refreshing: true,
        }
      : { state: "loading" };
  }

  return { resource, reload };
}
