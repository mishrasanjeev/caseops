/**
 * End-to-end Playwright regression suite for the 30 Dec 2026 Web & Mobile
 * bug workbooks (Bug-004, Bug-005A, Bug-005B, and MOB-013/014/015 parity):
 * - Bug-004 & Bug-005A: Ask Workspace completes multi-turn queries without
 *   unavailable errors and retains matter-document grounding across natural
 *   follow-up questions.
 * - Bug-005B: IP trademark docket in-app alerts render newest-first inside the
 *   Hearings and deadlines view with DD-MM-YYYY dates, structured metadata,
 *   unverified source-date warnings, and zero raw internal paths.
 * - MOB-013/014/015 Web/API parity: Matters header menu exposes Bulk upload,
 *   Bulk update (gated on matters:edit), and Litigant lookup flows cleanly.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";
import "./support/local-python-fixture";
import "./support/run-id";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./dec30-2026-bugs-and-enhancements.body.cjs") =>
  require("./dec30-2026-bugs-and-enhancements.body.cjs");

test(
  "Ask Workspace retains matter document grounding across multi-turn natural follow-ups without unavailable errors",
  async ({ page }) =>
    body().askWorkspaceMultiTurnDocumentGrounding({ page }),
);

test(
  "IP docket in-app alerts render newest first with formatted DD-MM-YYYY dates and unverified source badges",
  async ({ page }) =>
    body().ipDocketInAppAlertsNewestFirstAndFormatted({ page }),
);

test(
  "Matters menu exposes Bulk upload, Bulk update, and Litigant lookup flows cleanly",
  async ({ page }) =>
    body().mattersBulkAndLitigantLookupNavigation({ page }),
);
