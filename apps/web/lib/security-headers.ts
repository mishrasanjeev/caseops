const DEFAULT_API_BASE_URL = "http://localhost:8000";
const DEFAULT_APP_URL = "http://localhost:3000";

type ContentSecurityPolicyInput = {
  nonce: string;
  apiBaseUrl?: string;
  appUrl?: string;
};

function canonicalOrigin(rawUrl: string, fallback: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin;
    }
  } catch {
    // Fall back to the canonical default origin if an env var is malformed.
  }
  return new URL(fallback).origin;
}

function loopbackConnectSources(apiOrigin: string): string[] {
  const sources = [apiOrigin];
  try {
    const parsed = new URL(apiOrigin);
    if (parsed.protocol !== "http:") return sources;
    if (parsed.hostname === "localhost") {
      parsed.hostname = "127.0.0.1";
      sources.push(parsed.origin);
    } else if (parsed.hostname === "127.0.0.1") {
      parsed.hostname = "localhost";
      sources.push(parsed.origin);
    }
  } catch {
    return sources;
  }
  return Array.from(new Set(sources));
}

export function buildContentSecurityPolicy({
  nonce,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  appUrl = DEFAULT_APP_URL,
}: ContentSecurityPolicyInput): string {
  const apiOrigin = canonicalOrigin(apiBaseUrl, DEFAULT_API_BASE_URL);
  const appOrigin = canonicalOrigin(appUrl, DEFAULT_APP_URL);
  const apiConnectSources = loopbackConnectSources(apiOrigin).join(" ");
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: blob: https://api.indiankanoon.org",
    "font-src 'self' data:",
    `connect-src 'self' ${apiConnectSources} ${appOrigin}`,
    "worker-src 'self' blob:",
    "media-src 'self'",
    "manifest-src 'self'",
  ];

  if (apiOrigin.startsWith("https://") && appOrigin.startsWith("https://")) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}
