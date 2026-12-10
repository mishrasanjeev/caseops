import { clearSession, getStoredContext, storeSession } from "@/lib/session";
import type { AuthSession } from "@/lib/api/schemas";

import { trackApiRequest } from "./activity";
import {
  API_BASE_URL,
  ApiError,
  NetworkError,
  apiValidationIssues,
  describeStructuredProblem,
  describeValidationIssues,
} from "./config";
import { localAcceptanceRequest } from "./local-acceptance";

const REFRESH_PATH = "/api/auth/refresh";
const DEFAULT_REQUEST_TIMEOUT_MS = 90_000;
/**
 * Whole-body downloads get the API's own request ceiling: Cloud Run ends any
 * response at API_TIMEOUT_SECONDS=120 (scripts/deploy-prod.sh), so the client
 * never abandons a download the server could still deliver. Keep the two equal.
 */
export const DOWNLOAD_REQUEST_TIMEOUT_MS = 120_000;
const REFRESH_TIMEOUT_MS = 15_000;

// EG-001 (2026-04-23): cookie name + header pair for the
// double-submit CSRF check. Must match core/cookies.py and
// core/csrf.py on the server.
const CSRF_COOKIE = "caseops_csrf";
const CSRF_HEADER = "X-CSRF-Token";
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const AUTH_REFRESH_TRIGGERS = new Set([
  "invalid_token",
  "missing_bearer_token",
  "expired_token",
]);

function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  // The CSRF cookie is intentionally NOT HttpOnly so we can read it
  // here. We never echo the session cookie itself — the browser
  // handles that via credentials: 'include'.
  const match = document.cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${CSRF_COOKIE}=`));
  if (!match) return null;
  return decodeURIComponent(match.slice(CSRF_COOKIE.length + 1));
}

/**
 * Return the double-submit CSRF header for direct fetch call sites that
 * cannot use apiRequest (for example, blob downloads). An absent cookie
 * deliberately produces no header so the server remains authoritative.
 */
export function getCsrfHeaders(): Record<string, string> {
  const csrf = readCsrfCookie();
  return csrf ? { [CSRF_HEADER]: csrf } : {};
}

// Single-flight refresh: many components may hit a 401 simultaneously;
// we want exactly one POST to /auth/refresh per expiry window, and all
// queued requests to await that same promise.
let inflightRefresh: Promise<string | null> | null = null;

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  return consumeResponseWithTimeout(input, init, timeoutMs, async (response) => response);
}

export async function fetchJsonWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  return consumeResponseWithTimeout(input, init, timeoutMs, async (response) => ({
    ok: response.ok,
    status: response.status,
    data: await response.json(),
  }));
}

export async function consumeResponseWithTimeout<T>(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number,
  consume: (response: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive finite number.");
  }
  const guardedInit = localAcceptanceRequest(
    input, init,
    process.env.NEXT_PUBLIC_CASEOPS_LOCAL_ACCEPTANCE === "1",
    typeof window === "undefined" ? null : window.location.origin,
  );
  const controller = new AbortController();
  const suppliedSignal = init.signal;
  let timedOut = false;
  const forwardAbort = () => controller.abort(suppliedSignal?.reason);
  if (suppliedSignal?.aborted) {
    forwardAbort();
  } else {
    suppliedSignal?.addEventListener("abort", forwardAbort, { once: true });
  }
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request deadline exceeded.", "TimeoutError"));
  }, timeoutMs);
  try {
    // JSON readers keep cancellation and the deadline through body consumption.
    return await trackApiRequest(async () => consume(
      await fetch(input, { ...guardedInit, signal: controller.signal }), controller.signal,
    ));
  } catch (error) {
    if (timedOut) {
      throw new NetworkError(
        `The workspace API did not respond within ${Math.ceil(timeoutMs / 1000)} seconds. Try again.`,
        error,
      );
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
    suppliedSignal?.removeEventListener("abort", forwardAbort);
  }
}

export async function refreshAccessToken(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh;
  // Cookie-first refresh: if we have any context at all, the browser
  // will send the session cookie with credentials: 'include'. We no
  // longer need to read the access token from JS.
  const haveContext = getStoredContext() !== null;
  if (!haveContext) return null;
  inflightRefresh = (async () => {
    try {
      const res = await fetchWithTimeout(
        resolveUrl(REFRESH_PATH),
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            // /refresh is exempt from CSRF (see core/csrf.py) but the
            // browser will still send the session cookie. The server
            // returns a fresh cookie + a new CSRF cookie value.
          },
        },
        REFRESH_TIMEOUT_MS,
      );
      if (!res.ok) {
        // Refresh itself unauthorized → the cookie is hard-expired.
        // Clear local context so the next /sign-in redirect is clean.
        if (res.status === 401) clearSession();
        return null;
      }
      const body = (await res.json()) as AuthSession;
      storeSession(body);
      // The body still carries access_token for one release as
      // bearer-fallback compat. The cookie path is what callers use.
      return body.access_token;
    } catch {
      return null;
    } finally {
      // Let the next expiry cycle start a new refresh.
      setTimeout(() => {
        inflightRefresh = null;
      }, 0);
    }
  })();
  return inflightRefresh;
}

export type ApiRequestInit = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  token?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
};

function resolveUrl(path: string): string {
  if (path.startsWith("http")) return path;
  if (!path.startsWith("/")) return `${API_BASE_URL}/${path}`;
  return `${API_BASE_URL}${path}`;
}

function isPortalApiPath(path: string): boolean {
  try {
    const pathname = new URL(
      resolveUrl(path),
      "https://caseops.invalid",
    ).pathname;
    return pathname === "/api/portal" || pathname.startsWith("/api/portal/");
  } catch {
    return path === "/api/portal" || path.startsWith("/api/portal/");
  }
}

function isNativeAuthorizationPath(path: string): boolean {
  try {
    return new URL(resolveUrl(path), "https://caseops.invalid").pathname ===
      "/api/auth/native/authorize";
  } catch {
    return false;
  }
}

function extractDetail(data: unknown, fallback: string): string {
  if (typeof data === "string") return data;
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    // A validation problem names each field, whichever API version answered,
    // so a toast never says "Input should be a valid list" about nothing.
    const issues = apiValidationIssues(obj);
    if (issues.length > 0) return describeValidationIssues(issues);
    const detail = obj.detail;
    // A structured refusal ({code, gaps}) otherwise reads as just "Conflict".
    if (typeof detail === "string") return describeStructuredProblem(obj, detail) ?? detail;
    if (detail && typeof detail === "object" && !Array.isArray(detail)) {
      const nested = detail as Record<string, unknown>;
      const message = typeof nested.detail === "string"
        ? nested.detail
        : typeof nested.message === "string" ? nested.message : null;
      const structured = describeStructuredProblem(nested, message);
      if (structured) return structured;
      if (message) return message;
    }
    if (Array.isArray(detail)) {
      // A bare FastAPI 422 ({"detail": [...]}) outside the problem envelope.
      const bareIssues = apiValidationIssues({ errors: detail });
      if (bareIssues.length > 0 && bareIssues.length === detail.length) {
        return describeValidationIssues(bareIssues);
      }
      return detail
        .map((item) => {
          if (typeof item === "string") return item;
          if (item && typeof item === "object") {
            const msg = (item as Record<string, unknown>).msg;
            if (typeof msg === "string") return msg;
          }
          return JSON.stringify(item);
        })
        .join(", ");
    }
  }
  return fallback;
}

export async function apiRequest<TResponse>(
  path: string,
  init: ApiRequestInit = {},
  _retry = false,
): Promise<TResponse> {
  const { method = "GET", body, headers = {}, signal, timeoutMs } = init;
  const portalRequest = isPortalApiPath(path);
  const nativeAuthorization = isNativeAuthorizationPath(path);
  // EG-001 (2026-04-23): cookie-first auth. We only attach a Bearer
  // header when the caller explicitly passes ``token`` — that path
  // exists for SDK-style usage (tests, scripts, embedded automation)
  // and as a one-release fallback for in-flight web bundles deployed
  // before the cookie cutover. The default browser path now relies
  // entirely on ``credentials: 'include'`` for the session cookie
  // and the X-CSRF-Token header below for state-changing requests.
  const explicitToken = init.token;

  const requestHeaders: Record<string, string> = { Accept: "application/json", ...headers };
  const hasBody = body !== undefined && body !== null;
  if (hasBody && !(body instanceof FormData) && !requestHeaders["Content-Type"]) {
    requestHeaders["Content-Type"] = "application/json";
  }
  if (explicitToken) {
    requestHeaders["Authorization"] = `Bearer ${explicitToken}`;
  }
  // CSRF: every state-changing request from the cookie path must
  // echo the JS-readable caseops_csrf cookie as the X-CSRF-Token
  // header. Skip when the caller passes an explicit bearer token —
  // the bearer path is exempt server-side too.
  const upperMethod = method.toUpperCase();
  if (
    !explicitToken &&
    MUTATING_METHODS.has(upperMethod) &&
    !requestHeaders[CSRF_HEADER]
  ) {
    Object.assign(requestHeaders, getCsrfHeaders());
  }

  const serializedBody = hasBody
    ? body instanceof FormData
      ? body
      : JSON.stringify(body)
    : undefined;

  let response: Response;
  try {
    response = await fetchWithTimeout(
      resolveUrl(path),
      {
        method,
        // credentials: 'include' makes the browser send the session
        // cookie cross-origin (web: caseops.ai → api: api.caseops.ai).
        // CORSMiddleware on the server already sets
        // Access-Control-Allow-Credentials: true to allow this.
        credentials: "include",
        headers: requestHeaders,
        body: serializedBody,
        signal,
      },
      timeoutMs,
    );
  } catch (err) {
    // fetch throws TypeError for DNS / offline / CORS preflight failure.
    // AbortError also reaches here but is re-thrown untouched so callers
    // can distinguish a user-initiated cancellation.
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    if (err instanceof NetworkError) throw err;
    throw new NetworkError(
      "Could not reach the workspace API. Check your connection and try again.",
      err,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  let parsed: unknown = null;
  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    parsed = await response.json().catch(() => null);
  } else {
    const text = await response.text().catch(() => "");
    parsed = text;
  }

  if (!response.ok) {
    // RFC 7807 responses carry a machine-readable `type` slug; fall
    // back to `null` when the response is a plain {detail: "…"}.
    let problemType: string | null = null;
    if (parsed && typeof parsed === "object") {
      const maybe = (parsed as Record<string, unknown>).type;
      if (typeof maybe === "string" && maybe.length > 0) {
        problemType = maybe;
      }
    }

    // Auto-refresh on expired-token 401. One retry, no recursion on
    // the refresh endpoint itself. The cookie path drives this for
    // browser callers; the bearer-token path also benefits when the
    // caller passed an explicit ``token`` (the refresh response will
    // include a fresh access_token in the body).
    //
    // 2026-04-26 (user-reported "Could not load your portfolio"):
    // The original condition only listed "invalid_token". When the
    // session cookie expires past its `exp` AND the browser stops
    // sending it (or the JWT signature checks fail differently), the
    // backend returns "missing_bearer_token" which fell through this
    // check, surfaced as a raw 401 toast, and stranded the user on a
    // broken /app shell. Both problemType slugs now trigger the
    // refresh-or-redirect path. If the refresh fails AND we're in
    // the cookie path (no explicit bearer), the second attempt will
    // hit the same 401, _retry=true so we won't loop, and the helper
    // below redirects to /sign-in instead of throwing into a toast.
    if (
      !_retry &&
      !portalRequest &&
      // A native grant belongs to this exact browser session and user gesture.
      // Refresh can change that session and must never replay this cookie-only
      // POST with the refresh response's bearer token. Let the normal 401
      // sign-in recovery below start a new explicit consent instead.
      !nativeAuthorization &&
      response.status === 401 &&
      problemType !== null &&
      AUTH_REFRESH_TRIGGERS.has(problemType) &&
      !path.endsWith(REFRESH_PATH)
    ) {
      const fresh = await refreshAccessToken();
      if (fresh || explicitToken === undefined) {
        // Cookie path: just retry — the browser now holds a fresh
        // session cookie. Bearer path: pass the new token so the
        // header is rebuilt with it.
        return apiRequest<TResponse>(
          path,
          fresh ? { ...init, token: fresh } : init,
          true,
        );
      }
    }
    // Final fallback for browser/cookie callers: an unrecoverable 401
    // (refresh tried + still 401, or refresh outright failed) means
    // the session is gone. Redirect to /sign-in instead of throwing
    // a raw 401 into whatever toast surface caught it. Per
    // `feedback_auth_ux_basics`: every authed surface needs the
    // graceful /sign-in redirect when refresh fails.
    if (
      response.status === 401 &&
      typeof window !== "undefined" &&
      !path.endsWith(REFRESH_PATH)
    ) {
      if (portalRequest) {
        const onPortalSignIn =
          window.location.pathname === "/portal/sign-in" ||
          window.location.pathname.startsWith("/portal/sign-in/");
        if (!onPortalSignIn) {
          // Portal cookies have a separate authentication boundary.
          // Do not leak a magic-link query into a next parameter.
          window.location.assign("/portal/sign-in");
        }
      } else if (
        explicitToken === undefined &&
        !window.location.pathname.startsWith("/sign-in")
      ) {
        const next = encodeURIComponent(
          window.location.pathname + window.location.search,
        );
        window.location.assign(`/sign-in?next=${next}`);
      }
    }

    throw new ApiError(
      response.status,
      extractDetail(parsed, `Request failed (${response.status}).`),
      parsed,
      problemType,
    );
  }
  return parsed as TResponse;
}

export type ApiBlobData = { blob: Blob; headers: Headers; status: number };
export type ApiBlobDataInit = Omit<ApiRequestInit, "body"> & { maxBytes?: number };
type BinaryResponseStatus = { status?: number };

function statusOnlyError(status: number): ApiError {
  return new ApiError(status, `Request failed (${status}).`, null, null);
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    if (signal.aborted) { void operation.catch(() => {}); abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function binaryBody(response: Response, signal: AbortSignal, maxBytes: number): Promise<Blob> {
  signal.throwIfAborted();
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw new NetworkError("The downloaded file exceeds the allowed size.", null);
  }
  if (!response.body) return new Blob([], { type: response.headers.get("content-type") ?? "" });
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await abortable(reader.read(), signal);
      signal.throwIfAborted();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > maxBytes) throw new NetworkError("The downloaded file exceeds the allowed size.", null);
      chunks.push(new Uint8Array(item.value));
    }
    return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

/**
 * Private binary data on the `apiRequest` cookie, explicit-bearer, refresh and
 * sign-in path: one deadline and the caller's signal cover authentication
 * recovery and the complete body. `maxBytes: Infinity` leaves the size policy
 * to the server for downloads that have no known client-side size.
 */
export async function apiBlobDataRequest(path: string, init: ApiBlobDataInit = {}): Promise<ApiBlobData> {
  const { maxBytes = 32 * 1024 * 1024, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = init;
  const validMaxBytes = maxBytes === Number.POSITIVE_INFINITY || (Number.isSafeInteger(maxBytes) && maxBytes > 0);
  if (!validMaxBytes || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("Binary size and timeout limits must be positive.");
  }
  const controller = new AbortController();
  const observed: BinaryResponseStatus = {};
  let timedOut = false;
  const cancel = () => controller.abort(init.signal?.reason);
  if (init.signal?.aborted) cancel();
  else init.signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request deadline exceeded", "TimeoutError"));
  }, timeoutMs);
  try {
    return await abortable(authenticatedBinaryRequest(path, { ...init, signal: controller.signal },
      async (response, signal) => ({ blob: await binaryBody(response, signal, maxBytes),
        headers: response.headers, status: response.status }), false, "no-store", init.token === undefined, observed), controller.signal);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (observed.status !== undefined) throw statusOnlyError(observed.status);
    if (timedOut) throw new NetworkError(`The workspace API did not respond within ${Math.ceil(timeoutMs / 1000)} seconds. Try again.`, error);
    throw error;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", cancel);
  }
}

/** A whole authenticated download whose size policy belongs to the server. */
export function apiDownloadRequest(
  path: string, init: Omit<ApiBlobDataInit, "maxBytes"> = {},
): Promise<ApiBlobData> {
  return apiBlobDataRequest(path, {
    timeoutMs: DOWNLOAD_REQUEST_TIMEOUT_MS, ...init, maxBytes: Number.POSITIVE_INFINITY,
  });
}

export type FetchedBlob = { ok: boolean; status: number; headers: Headers; blob: Blob };

/**
 * A download that keeps its caller's own auth and status handling: one deadline
 * and the caller's signal cover the headers and the complete body of any
 * status, with no client byte cap. Failures before headers match
 * `fetchWithTimeout`; `onHeaders` lets a caller tell the two phases apart.
 */
export async function fetchBlobWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DOWNLOAD_REQUEST_TIMEOUT_MS,
  onHeaders?: () => void,
): Promise<FetchedBlob> {
  return consumeResponseWithTimeout(input, init, timeoutMs, async (response, signal) => {
    onHeaders?.();
    try {
      const blob = await binaryBody(response, signal, Number.POSITIVE_INFINITY);
      return { ok: response.ok, status: response.status, headers: response.headers, blob };
    } catch (error) {
      if (signal.aborted) throw error;
      throw new NetworkError("The download was interrupted. Try again.", error);
    }
  });
}

async function authenticatedBinaryRequest<T>(
  path: string, init: Omit<ApiRequestInit, "body">,
  consume: (response: Response, signal: AbortSignal) => Promise<T>,
  _retry = false, cache?: RequestCache, cookieCaller = init.token === undefined,
  observed: BinaryResponseStatus = {},
): Promise<T> {
  const { method = "GET", headers = {}, signal, timeoutMs } = init;
  signal?.throwIfAborted();
  const explicitToken = init.token;
  const portalRequest = isPortalApiPath(path);
  const requestHeaders: Record<string, string> = {
    Accept: "*/*",
    ...headers,
  };
  if (explicitToken) {
    requestHeaders.Authorization = `Bearer ${explicitToken}`;
  }

  let response: Response;
  let parsed: unknown = null;
  let value: T | undefined;
  try {
    response = await consumeResponseWithTimeout(
      resolveUrl(path),
      {
        method,
        credentials: "include",
        headers: requestHeaders,
        signal,
        cache,
      },
      timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      async (response, bodySignal) => {
        observed.status = response.ok ? undefined : response.status;
        if (response.ok) {
          try {
            value = await consume(response, bodySignal);
          } catch (error) {
            if (bodySignal.aborted || error instanceof NetworkError) throw error;
            throw new NetworkError("The download was interrupted. Try again.", error);
          }
        } else {
          const text = await (await binaryBody(response, bodySignal, 64 * 1024)).text();
          const media = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
          if (media === "application/json" || media.endsWith("+json")) {
            try { parsed = JSON.parse(text); } catch { parsed = null; }
          } else parsed = text;
        }
        bodySignal.throwIfAborted();
        return response;
      },
    );
  } catch (error) {
    if (observed.status !== undefined) throw statusOnlyError(observed.status);
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof NetworkError) throw error;
    throw new NetworkError(
      "Could not reach the workspace API. Check your connection and try again.",
      error,
    );
  }

  if (response.ok) return value as T;
  const problemType =
    parsed &&
    typeof parsed === "object" &&
    typeof (parsed as Record<string, unknown>).type === "string"
      ? ((parsed as Record<string, unknown>).type as string)
      : null;

  if (
    !_retry &&
    !portalRequest &&
    response.status === 401 &&
    problemType !== null &&
    AUTH_REFRESH_TRIGGERS.has(problemType) &&
    !path.endsWith(REFRESH_PATH)
  ) {
    observed.status = undefined;
    const fresh = await refreshAccessToken();
    if (fresh || explicitToken === undefined) {
      return authenticatedBinaryRequest(
        path,
        fresh ? { ...init, token: fresh } : init,
        consume, true, cache, cookieCaller, observed,
      );
    }
  }

  if (
    response.status === 401 &&
    typeof window !== "undefined" &&
    !path.endsWith(REFRESH_PATH)
  ) {
    if (portalRequest) {
      const onPortalSignIn =
        window.location.pathname === "/portal/sign-in" ||
        window.location.pathname.startsWith("/portal/sign-in/");
      if (!onPortalSignIn) window.location.assign("/portal/sign-in");
    } else if (
      cookieCaller &&
      !window.location.pathname.startsWith("/sign-in")
    ) {
      const next = encodeURIComponent(
        window.location.pathname + window.location.search,
      );
      window.location.assign(`/sign-in?next=${next}`);
    }
  }

  throw new ApiError(
    response.status,
    extractDetail(parsed, `Request failed (${response.status}).`),
    parsed,
    problemType,
  );
}
