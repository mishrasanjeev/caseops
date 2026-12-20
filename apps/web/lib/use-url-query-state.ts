"use client";

import * as nextNavigation from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const URL_QUERY_SYNC_EVENT = "caseops:url-query-sync";

function readOptionalNextSearch(): string | null {
  try {
    const maybeHook = (
      nextNavigation as unknown as {
        useSearchParams?: () => { toString(): string } | null;
      }
    ).useSearchParams;
    if (typeof maybeHook !== "function") return null;
    const params = maybeHook();
    return params ? params.toString() : null;
  } catch {
    return null;
  }
}

function readLocationSearch(fallbackNextSearch: string | null): string {
  if (typeof window !== "undefined") {
    const raw = window.location.search;
    if (raw) return raw.startsWith("?") ? raw.slice(1) : raw;
    if (fallbackNextSearch) return fallbackNextSearch;
    return "";
  }
  return fallbackNextSearch ?? "";
}

export type SetUrlQueryOptions = {
  /** Push a new browser history entry instead of replacing the current entry. */
  history?: "replace" | "push";
};

/**
 * Synchronizes bookmarkable screen state with URL query parameters while
 * remaining 100% resilient to partial `vi.mock("next/navigation")` stubs in
 * colocated unit tests (never depends on `useRouter` or requires `Suspense`).
 */
export function useUrlQueryParams<T extends Record<string, string>>(
  defaults: T,
): [T, (patch: Partial<T>, options?: SetUrlQueryOptions) => void] {
  const nextSearch = readOptionalNextSearch();
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;

  const [rawSearch, setRawSearch] = useState<string>(() =>
    readLocationSearch(nextSearch),
  );

  useEffect(() => {
    setRawSearch(readLocationSearch(nextSearch));
  }, [nextSearch]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const sync = () => {
      const loc = window.location.search;
      setRawSearch(loc.startsWith("?") ? loc.slice(1) : loc);
    };
    window.addEventListener("popstate", sync);
    window.addEventListener(URL_QUERY_SYNC_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(URL_QUERY_SYNC_EVENT, sync);
    };
  }, []);

  const values = useMemo<T>(() => {
    const params = new URLSearchParams(rawSearch);
    const out: Record<string, string> = {};
    for (const [key, fallback] of Object.entries(defaultsRef.current)) {
      const present = params.get(key);
      out[key] = present !== null ? present : fallback;
    }
    return out as T;
  }, [rawSearch]);

  const setParams = useCallback(
    (patch: Partial<T>, options?: SetUrlQueryOptions) => {
      if (typeof window === "undefined") return;
      const url = new URL(window.location.href);
      for (const [key, nextVal] of Object.entries(patch)) {
        if (nextVal === undefined) continue;
        const normalized = String(nextVal);
        const def = defaultsRef.current[key] ?? "";
        if (!normalized || normalized === def) {
          url.searchParams.delete(key);
        } else {
          url.searchParams.set(key, normalized);
        }
      }
      const nextRelative = `${url.pathname}${url.search}${url.hash}`;
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextRelative !== currentRelative) {
        if (options?.history === "push") {
          window.history.pushState(null, "", nextRelative);
        } else {
          window.history.replaceState(null, "", nextRelative);
        }
      }
      const nextRaw = url.search.startsWith("?")
        ? url.search.slice(1)
        : url.search;
      setRawSearch(nextRaw);
      window.dispatchEvent(new Event(URL_QUERY_SYNC_EVENT));
    },
    [],
  );

  return [values, setParams];
}

export function useUrlQueryParam(
  key: string,
  defaultValue = "",
): [string, (next: string, options?: SetUrlQueryOptions) => void] {
  const defaults = useMemo(
    () => ({ [key]: defaultValue }),
    [key, defaultValue],
  );
  const [values, setParams] = useUrlQueryParams(defaults);
  const setValue = useCallback(
    (next: string, options?: SetUrlQueryOptions) => {
      setParams({ [key]: next }, options);
    },
    [key, setParams],
  );
  return [values[key] ?? defaultValue, setValue];
}

/**
 * Debounces rapidly typed filter/search strings (`delayMs = 250`) while
 * returning empty resets immediately so Clear/Reset buttons feel instant.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    if (value === "" || value === null) {
      setDebounced(value);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
