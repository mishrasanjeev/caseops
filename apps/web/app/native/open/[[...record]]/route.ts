import { NATIVE_OPEN_RESPONSE_HEADERS, NATIVE_OPEN_SCRUB_SCRIPT } from '@/lib/native-callback-headers';

export const dynamic = 'force-dynamic';

// This anonymous fallback neither reads nor reflects the record locator. The
// app must authenticate and revalidate the exact record before displaying it.
export function GET(): Response {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open CaseOps</title><script>${NATIVE_OPEN_SCRUB_SCRIPT}</script></head><body><h1>Open this record in CaseOps</h1><p>Return to the CaseOps app and sign in to the matching workspace. If the app did not open, check that the latest version is installed, then open the original link again.</p></body></html>`, {
    status: 200,
    headers: NATIVE_OPEN_RESPONSE_HEADERS,
  });
}
