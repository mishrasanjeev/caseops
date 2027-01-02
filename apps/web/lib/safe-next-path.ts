const POST_LOGIN_FALLBACK = "/app";
const POST_LOGIN_ORIGIN = new URL("https://caseops.invalid");
const RAW_UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f\\]/;
const ENCODED_UNSAFE_PATH_CHARACTERS = /%(?:0[0-9a-f]|1[0-9a-f]|2f|5c|7f)/i;

/**
 * Limit a post-authentication redirect to the CaseOps workspace.
 *
 * URL parsing canonicalizes dot segments before the /app allow-list check,
 * while the explicit raw checks cover browser backslash normalization and
 * encoded separator variants that can be interpreted differently downstream.
 */
export function safePostLoginPath(candidate: string | null | undefined): string {
  if (!candidate || candidate !== candidate.trim()) {
    return POST_LOGIN_FALLBACK;
  }
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    RAW_UNSAFE_CHARACTERS.test(candidate)
  ) {
    return POST_LOGIN_FALLBACK;
  }

  try {
    const parsed = new URL(candidate, POST_LOGIN_ORIGIN);
    if (parsed.origin !== POST_LOGIN_ORIGIN.origin) {
      return POST_LOGIN_FALLBACK;
    }
    if (
      ENCODED_UNSAFE_PATH_CHARACTERS.test(parsed.pathname) ||
      (parsed.pathname !== "/native/sign-in" && parsed.pathname !== "/app" && !parsed.pathname.startsWith("/app/"))
    ) {
      return POST_LOGIN_FALLBACK;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return POST_LOGIN_FALLBACK;
  }
}

const PORTAL_NEXT_STORAGE_KEY = "caseops_portal_next_path";

/**
 * Validate a portal deep-link path (e.g. /portal/matters/<uuid> or
 * /portal/oc/matters/<uuid>). Rejects /portal/sign-in and /portal/verify so
 * single-use magic-link tokens can never be reflected into a next parameter.
 */
export function safePortalNextPath(
  candidate: string | null | undefined,
): string | null {
  if (!candidate || candidate !== candidate.trim()) {
    return null;
  }
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    RAW_UNSAFE_CHARACTERS.test(candidate)
  ) {
    return null;
  }
  try {
    const parsed = new URL(candidate, POST_LOGIN_ORIGIN);
    if (parsed.origin !== POST_LOGIN_ORIGIN.origin) {
      return null;
    }
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    if (
      ENCODED_UNSAFE_PATH_CHARACTERS.test(parsed.pathname) ||
      (path !== "/portal" && !path.startsWith("/portal/")) ||
      path === "/portal/sign-in" ||
      path.startsWith("/portal/sign-in/") ||
      path === "/portal/verify" ||
      path.startsWith("/portal/verify/")
    ) {
      return null;
    }
    return path;
  } catch {
    return null;
  }
}

export function storePortalNextPath(candidate: string | null | undefined): void {
  if (typeof window === "undefined") return;
  const safe = safePortalNextPath(candidate);
  if (!safe || safe === "/portal" || safe === "/portal/oc") return;
  try {
    window.sessionStorage.setItem(PORTAL_NEXT_STORAGE_KEY, safe);
  } catch {
    /* ignore storage quota / private mode */
  }
}

export function readStoredPortalNextPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return safePortalNextPath(window.sessionStorage.getItem(PORTAL_NEXT_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function clearStoredPortalNextPath(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PORTAL_NEXT_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Validate a post-authentication redirect inside the Platform Console
 * (/platform/leads, /platform/reports, /platform/admins, etc.).
 */
export function safePlatformNextPath(
  candidate: string | null | undefined,
  fallback = "/platform/reports",
): string {
  if (!candidate || candidate !== candidate.trim()) {
    return fallback;
  }
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    RAW_UNSAFE_CHARACTERS.test(candidate)
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(candidate, POST_LOGIN_ORIGIN);
    if (parsed.origin !== POST_LOGIN_ORIGIN.origin) {
      return fallback;
    }
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    if (
      ENCODED_UNSAFE_PATH_CHARACTERS.test(parsed.pathname) ||
      !path.startsWith("/platform/") ||
      path === "/platform/sign-in" ||
      path === "/platform/setup" ||
      path === "/platform/reset-password"
    ) {
      return fallback;
    }
    return `${path}${parsed.search}`;
  } catch {
    return fallback;
  }
}

const PLATFORM_NEXT_STORAGE_KEY = "caseops_platform_next_path";

export function storePlatformNextPath(candidate: string | null | undefined): void {
  if (typeof window === "undefined") return;
  const safe = safePlatformNextPath(candidate, "");
  if (!safe || safe === "/platform/reports") return;
  try {
    window.sessionStorage.setItem(PLATFORM_NEXT_STORAGE_KEY, safe);
  } catch {
    /* ignore storage quota / private mode */
  }
}

export function readStoredPlatformNextPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = safePlatformNextPath(window.sessionStorage.getItem(PLATFORM_NEXT_STORAGE_KEY), "");
    return stored || null;
  } catch {
    return null;
  }
}

export function clearStoredPlatformNextPath(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PLATFORM_NEXT_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
