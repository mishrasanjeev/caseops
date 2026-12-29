"use client";

import * as nextNavigation from "next/navigation";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { whenApiQuiet } from "@/lib/api/activity";
import { apiRequest, refreshAccessToken } from "@/lib/api/client";
import {
  type StoredContext,
  clearSession,
  getStoredContext,
  markIntentionalSignOut,
  refreshStoredContext,
  subscribeSession,
} from "@/lib/session";

// Pre-emptive refresh cadence. Access token TTL is 120 min (api settings).
// Refreshing every 45 min keeps the session alive indefinitely while the
// tab is open, and leaves a comfortable margin for clock skew + retries.
const REFRESH_INTERVAL_MS = 45 * 60 * 1000;

// Capabilities are cached at sign-in. A role change, or a release that adds a
// capability (Aishwarya 2026-12-03 row 6: documents:delete), must reach a tab
// that is already open: read the context again after load and whenever the tab
// becomes visible, at most once a minute across every hook instance. The read
// waits until the page's own API reads have been quiet, so it never joins a
// first-load burst (IPLF-063B allows at most two reads in flight).
const CONTEXT_RELOAD_MIN_INTERVAL_MS = 60 * 1000;
const CONTEXT_RELOAD_QUIET_MS = 2_000;
let lastContextReloadAt = Number.NEGATIVE_INFINITY;

function isStoredContext(value: unknown): value is StoredContext {
  const row = value as Partial<StoredContext> | null | undefined;
  return Boolean(
    row && typeof row.company?.id === "string" && typeof row.user?.id === "string"
      && typeof row.membership?.id === "string" && Array.isArray(row.capabilities)
      && row.capabilities.every((item) => typeof item === "string"),
  );
}

async function reloadStoredContext(): Promise<void> {
  const now = Date.now();
  const sinceLast = now - lastContextReloadAt;
  // A clock set backwards never blocks the reload.
  if (sinceLast >= 0 && sinceLast < CONTEXT_RELOAD_MIN_INTERVAL_MS) return;
  lastContextReloadAt = now;
  try {
    const fresh = await apiRequest<unknown>("/api/auth/me", {});
    if (isStoredContext(fresh)) refreshStoredContext(fresh);
  } catch {
    // Keep the cached context; an expired session is handled by the API client.
  }
}

export type SessionState = {
  status: "loading" | "authenticated" | "anonymous";
  token: string | null;
  context: StoredContext | null;
};

export type SessionValue = SessionState & {
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

function useOptionalPathname(): string | null {
  // Partial Vitest mocks of `next/navigation` wrap the module in a Proxy that
  // throws on property access for unmocked exports like `usePathname`.
  // In Next.js runtime `usePathname` is always defined, so the hook order is constant.
  let readPathname: (() => string | null) | undefined;
  try {
    readPathname = (nextNavigation as { usePathname?: () => string | null }).usePathname;
  } catch {
    return null;
  }
  return typeof readPathname === "function" ? readPathname() : null;
}

function useSessionController(enabled: boolean): SessionValue {
  const pathname = useOptionalPathname();
  const [state, setState] = useState<SessionState>({
    status: "loading",
    token: null,
    context: null,
  });

  const read = useCallback(() => {
    // EG-001 (2026-04-23): the access token now lives in an HttpOnly
    // cookie that JS cannot read, so we derive auth status from
    // whether we have stored context (workspace + user + membership)
    // alone. ``token`` stays in the state shape for back-compat with
    // call sites that still read ``state.token``; it is always null.
    const context = getStoredContext();
    setState({
      token: null,
      context,
      status: context ? "authenticated" : "anonymous",
    });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    read();
    const unsub = subscribeSession(read);
    return unsub;
  }, [enabled, read]);

  // Keep the bearer token fresh while the tab is open. Without this the
  // 120-min JWT silently expires mid-session and every subsequent API
  // call returns 401 with no recovery — the exact failure Sanjeev hit
  // in prod on 2026-04-20.
  useEffect(() => {
    if (!enabled || state.status !== "authenticated") return;
    const id = window.setInterval(() => {
      void refreshAccessToken();
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [enabled, state.status]);

  useEffect(() => {
    if (!enabled || state.status !== "authenticated") return;
    const unmounted = new AbortController();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void whenApiQuiet(CONTEXT_RELOAD_QUIET_MS, unmounted.signal).then((quiet) => {
          if (quiet) void reloadStoredContext();
        });
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unmounted.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, state.status]);

  // Re-check capabilities after the API settles on initial mount and on
  // client-side route transitions even though SessionProvider stays mounted
  // across App Router navigations. Throttled to once per minute globally.
  useEffect(() => {
    if (!enabled || state.status !== "authenticated") return;
    const unmounted = new AbortController();
    void whenApiQuiet(CONTEXT_RELOAD_QUIET_MS, unmounted.signal).then((quiet) => {
      if (quiet) void reloadStoredContext();
    });
    return () => {
      unmounted.abort();
    };
  }, [enabled, state.status, pathname]);

  const refresh = useCallback(async () => {
    read();
    if (getStoredContext()) {
      await reloadStoredContext();
    }
  }, [read]);

  const signOut = useCallback(async () => {
    // EG-001 (2026-04-23): the session credential lives in an
    // HttpOnly cookie that JS cannot delete. Hitting /api/auth/logout
    // makes the server respond with Set-Cookie max-age=0 to wipe
    // both the session and CSRF cookies. The shared client supplies
    // cookie credentials and the double-submit CSRF header. Local
    // context is always cleared, but a rejection still reaches the
    // caller so the UI cannot report a false server-side success.
    try {
      await apiRequest<void>("/api/auth/logout", { method: "POST" });
    } finally {
      markIntentionalSignOut();
      clearSession();
    }
  }, []);

  return useMemo(
    () => ({ ...state, refresh, signOut }),
    [state, refresh, signOut],
  );
}

/**
 * Mounts one session subscription, one 45-minute refresh interval, one
 * visibilitychange listener, and one quiet-window context reload for the
 * entire tree, eliminating duplicate timers/listeners across nested
 * `useSession` / `useCapability` / `useResolvedCapabilities` / `useRole` calls.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const existing = useContext(SessionContext);
  const controller = useSessionController(existing === null);
  const value = existing ?? controller;
  return createElement(SessionContext.Provider, { value }, children);
}

export function useSession(): SessionValue {
  const fromContext = useContext(SessionContext);
  const standalone = useSessionController(fromContext === null);
  return fromContext ?? standalone;
}
