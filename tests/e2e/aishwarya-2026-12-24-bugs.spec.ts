/**
 * Aishwarya 24 Dec 2026 Bug List E2E regression suite (6 items: BUG-01..BUG-06).
 *
 * Dual-mode (local App CI / Docker with ephemeral tenant bootstrap + live
 * production against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is set):
 * - Test 1: Cause List dynamic Notes vertical expansion matching Warnings height
 *   while preserving 2-line compact clamp on Ready rows (BUG-01), global Title
 *   Case table headers without CSS uppercase across Cause List, Matters, Notices,
 *   Clients, and Outside Counsel (BUG-02), Title Case sidebar group headers and
 *   More subheaders without ALL-CAPS (BUG-05), and single User guide navigation
 *   in the sidebar with the duplicate Topbar profile menu entry removed (BUG-06).
 * - Test 2: IP Client Portal strict Client Name validation rejecting numeric-only
 *   and special-character-only inputs on UI and API plus Admin portal sibling
 *   (BUG-03), and Madrid Portfolio Intake full field-level validation across
 *   Docket title, Mark, Holder, WIPO reference, Source URL, Source reference,
 *   and Class goods/services on UI and API (BUG-04).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./aishwarya-2026-12-24-bugs.body.cjs") =>
  require("./aishwarya-2026-12-24-bugs.body.cjs");

test(
  "Cause List dynamic Notes expansion on multi-warning rows, global Title Case table headers, Title Case sidebar headers, and single User guide navigation",
  async ({ page, request }) =>
    body().causeListDynamicNotesGlobalTableHeadersAndSidebarHygiene({ page, request }),
);

test(
  "IP Client Portal strict Client Name validation and Madrid Portfolio Intake full field-level validation",
  async ({ page, request }) =>
    body().ipClientPortalAndMadridIntakeValidation({ page, request }),
);
