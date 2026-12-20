/**
 * One gate for every link built from a stored or external value.
 *
 * Aishwarya 2026-12-03 row 5: a court case's stored source_reference (a bare
 * PDF file name from corpus ingest) was rendered as <a href>. The browser
 * resolved it against /app/courts/delhi-hc and opened a court profile that
 * does not exist. A stored value is never trusted to be a URL: it becomes a
 * link only through these helpers, and the source audit
 * (lib/stored-href-audit.test.ts) fails when a raw stored value reaches href.
 */

import { API_BASE_URL } from "@/lib/api/config";

export type ExternalHrefCheck =
  | { href: string; reason: null }
  | { href: null; reason: string };

const NO_LINK = "No link is recorded";
const NOT_WEB_ADDRESS = "Not a web address";
const UNSUPPORTED = "Unsupported link type";
const CREDENTIALS = "The link contains sign-in details";

/** Accept only an absolute http(s) URL with a host and no embedded credentials. */
export function checkExternalHref(value: unknown): ExternalHrefCheck {
  if (typeof value !== "string" || !value.trim()) return { href: null, reason: NO_LINK };
  const raw = value.trim();
  // A value without a scheme would resolve relative to the current page.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) return { href: null, reason: NOT_WEB_ADDRESS };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { href: null, reason: NOT_WEB_ADDRESS };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { href: null, reason: UNSUPPORTED };
  }
  if (!parsed.hostname) return { href: null, reason: NOT_WEB_ADDRESS };
  if (parsed.username || parsed.password) return { href: null, reason: CREDENTIALS };
  // The validated value as stored: browsers resolve it exactly as the parsed URL.
  return { href: raw, reason: null };
}

/** The absolute http(s) URL (trimmed), or null when the value must not be a link. */
export function externalHref(value: unknown): string | null {
  return checkExternalHref(value).href;
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "127.0.0.1" || lower === "localhost" || lower === "[::1]";
}

/**
 * Accept only an absolute HTTPS URL (with valid host, no embedded credentials,
 * and no ASCII control characters) for programmatic OAuth/payment navigations.
 *
 * When the application itself is served from a local loopback HTTP origin
 * (`http://127.0.0.1` / `http://localhost` during local dev or CI E2E),
 * loopback HTTP emulator targets are also permitted; non-loopback HTTP and any
 * HTTP target from an HTTPS page are always rejected.
 */
export function safeExternalHttpsUrl(
  value: unknown,
  currentOrigin?: { protocol: string; hostname: string } | null,
): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (!parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === "https:") {
    return parsed.toString();
  }
  if (parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname)) {
    const origin =
      currentOrigin !== undefined
        ? currentOrigin
        : typeof window !== "undefined"
          ? window.location
          : null;
    if (origin && origin.protocol === "http:" && isLoopbackHostname(origin.hostname)) {
      return parsed.toString();
    }
  }
  return null;
}

/**
 * Build a safe `mailto:` href only when the email value contains no query,
 * fragment, whitespace, or control characters that could inject mail headers.
 */
export function safeMailtoHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || raw.length > 320) return null;
  if (!/^[^\s@/?#&"'<>\\]+@[^\s@/?#&"'<>\\]+\.[^\s@/?#&"'<>\\]+$/.test(raw)) {
    return null;
  }
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code < 0x21 || code === 0x7f) return null;
  }
  return `mailto:${raw}`;
}

/**
 * A server-built path inside this app (for example "/app/matters/42"). Rejects
 * protocol-relative ("//host"), backslash, scheme and bare relative values so
 * an API value can never navigate off-site or relative to the current page.
 */
export function internalAppHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  // Control characters and backslashes are never part of an app path.
  for (const character of raw) {
    const code = character.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || character === "\\") return null;
  }
  return raw;
}

/**
 * A stored source that may be either an authenticated CaseOps API path
 * ("/api/...", served from the API origin) or an absolute web address.
 */
export function apiOrExternalHref(value: unknown): string | null {
  const path = internalAppHref(value);
  if (path) return path.startsWith("/api/") ? `${API_BASE_URL}${path}` : null;
  return externalHref(value);
}

/** The in-app judgment viewer for one authority, optionally remembering where the reader came from. */
export function authorityViewerHref(authorityId: string, from?: string | null): string {
  const base = `/app/research/authorities/${encodeURIComponent(authorityId)}`;
  const back = from ? viewerBackHref(from) : null;
  return back ? `${base}?from=${encodeURIComponent(back)}` : base;
}

const ALLOWED_RESEARCH_BACK_PARAMS = new Set([
  "q",
  "query",
  "mode",
  "forum",
  "court",
  "type",
  "act",
  "lang",
  "short",
  "page",
  "tab",
  "matter",
  "answer",
  "run",
]);

/** The only places the viewer's Back link may return to. */
export function viewerBackHref(value: unknown): string | null {
  const path = internalAppHref(value);
  if (!path) return null;
  const queryIndex = path.indexOf("?");
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  if (!/^\/app\/(?:courts|research)(?:\/[A-Za-z0-9._~%-]+)*$/.test(pathname)) {
    return null;
  }
  if (queryIndex === -1) return pathname;
  // Query preservation is strictly scoped to /app/research and /app/research/brief-analysis
  // with allowlisted search/filter/session parameters (BUG-02); never permit arbitrary redirect params.
  if (pathname !== "/app/research" && pathname !== "/app/research/brief-analysis") {
    return null;
  }
  const rawQuery = path.slice(queryIndex + 1);
  if (!rawQuery || rawQuery.includes("#")) return null;
  const params = new URLSearchParams(rawQuery);
  for (const [key, val] of params.entries()) {
    if (!ALLOWED_RESEARCH_BACK_PARAMS.has(key)) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(val.trim())) return null;
  }
  return path;
}
