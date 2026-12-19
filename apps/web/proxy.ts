import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { buildContentSecurityPolicy } from "@/lib/security-headers";
import { platformPrivacyHeaders } from "@/lib/platform/privacy";
import {
  isNativeCallbackDocument,
  isNativeOpenDocument,
  NATIVE_CALLBACK_RESPONSE_HEADERS,
  NATIVE_OPEN_RESPONSE_HEADERS,
} from '@/lib/native-callback-headers';

const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";
const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

const TOKEN_SENSITIVE_PATHS = new Set([
  "/account/setup",
  "/account/reset-password",
  "/portal/verify",
  "/portal/intake",
]);

const TOKEN_SENSITIVE_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

export function proxy(request: NextRequest) {
  const nativeDocumentHeaders = isNativeCallbackDocument(request.nextUrl.pathname, request.method)
    ? NATIVE_CALLBACK_RESPONSE_HEADERS
    : isNativeOpenDocument(request.nextUrl.pathname, request.method)
      ? NATIVE_OPEN_RESPONSE_HEADERS
      : null;
  if (nativeDocumentHeaders) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete('x-nonce');
    requestHeaders.set('Content-Security-Policy', nativeDocumentHeaders['Content-Security-Policy']);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    // Next preserves headers already installed by routing/proxy when sending a
    // Route Handler Response. Set the exact same restricted policy at both layers.
    for (const [name, value] of Object.entries(nativeDocumentHeaders)) response.headers.set(name, value);
    return response;
  }
  const nonce = createNonce();
  const contentSecurityPolicy = buildContentSecurityPolicy({
    nonce,
    apiBaseUrl,
    appUrl,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  for (const [name, value] of Object.entries(platformPrivacyHeaders(request.nextUrl.pathname))) {
    response.headers.set(name, value);
  }
  if (TOKEN_SENSITIVE_PATHS.has(request.nextUrl.pathname)) {
    for (const [name, value] of Object.entries(TOKEN_SENSITIVE_HEADERS)) {
      response.headers.set(name, value);
    }
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
