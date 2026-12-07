/**
 * B4-ADJ-07 (Ram batch 4 adjacent defect, 2026-11-01): an IP document could
 * not be retired, so every tester upload stayed in the tenant for good.
 *
 * Signed in as the tester through the real sign-in form (production: Ram on
 * test-legal; local: a fresh tenant shaped like it), each run:
 *   1. creates a disposable, clock-stamped trademark docket through the
 *      "New trademark" panel;
 *   2. uploads a document to it from the Documents tab;
 *   3. opens Retire on that document, is told (on the field) that the reason
 *      is too short without any request leaving the browser, then retires it
 *      with a reason;
 *   4. sees it leave the current list and every picker the API serves, and
 *      finds it, read-only with its reason, under "Show retired documents";
 *   5. retires the docket (API oracle cleanup, as the ip-create journey does).
 *
 * The refusal while a live record relies on the document is proven through
 * the UI by ram-2026-10-31-recordals.spec.ts (a draft recordal blocks it, the
 * withdrawn recordal releases it). B4-ADJ-06 (event- and deadline-linked
 * documents in the docket list) has no UI path that creates such a link, so it
 * is proven by apps/api/tests/test_ip_document_retirement_20261101.py.
 * Traces, screenshots and video stay off because the runtime holds the
 * tester's credentials.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-documents.body.cjs calls it.
import "./support/ram-bugs4";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-documents.body.cjs calls it.
import "./support/ip-documents";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-11-01-adj-documents.body.cjs") => require("./ram-2026-11-01-adj-documents.body.cjs");

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

test("B4-ADJ-07 Ram retires a mistaken upload from the Documents tab and finds it under history", async ({ page, request, baseURL }, info) => body().b4Adj07RamRetiresA({ page, request, baseURL }, info));

test("B4-ADJ-07 [mobile] the retire panel, its field error and the history card fit 393px", async ({ page, request, baseURL }, info) => body().b4Adj07MobileTheRetire({ page, request, baseURL }, info));
