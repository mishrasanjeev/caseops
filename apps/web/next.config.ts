import type { NextConfig } from "next";
import { NATIVE_CALLBACK_PATH, NATIVE_OPEN_PATH } from './lib/native-callback-headers';

// CSP is generated in proxy.ts because script nonces must be
// per-request. This file keeps static browser-hardening headers that
// do not need request context.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: [
      "camera=()",
      "microphone=()",
      "geolocation=()",
      "interest-cohort=()",
      "payment=()",
      "usb=()",
      "magnetometer=()",
      "gyroscope=()",
      "accelerometer=()",
    ].join(", "),
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Send every page's title and description with its head, to every user
  // agent. Left unset, Next streams them to browsers after the page. When a
  // link is followed before its prefetch has come back and the head is drawn
  // before they arrive, React keeps them out for a further 300 ms: the tab
  // shows the address instead of the title, and an accessibility scan run
  // then reports "document-title". No page here has a generateMetadata, so
  // there is nothing slow to wait for.
  htmlLimitedBots: /.*/,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: NATIVE_CALLBACK_PATH,
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: NATIVE_OPEN_PATH,
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: `${NATIVE_OPEN_PATH}/:path*`,
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      ...[
        "/account/setup",
        "/account/reset-password",
        "/portal/verify",
        "/portal/intake",
      ].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store, max-age=0, must-revalidate" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      })),
    ];
  },
  async redirects() {
    return [
      {
        source: "/legacy",
        destination: "/app",
        permanent: true,
      },
      {
        source: "/legacy/:path*",
        destination: "/app",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [
          {
            type: "host",
            value: "www.caseops.ai",
          },
        ],
        destination: "https://caseops.ai/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
