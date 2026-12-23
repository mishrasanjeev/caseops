/**
 * Aishwarya 23 Dec 2026 Bug List E2E regression suite (15 items: BUG-01..BUG-15).
 *
 * Dual-mode (local App CI / Docker with ephemeral tenant bootstrap + live
 * production against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is set):
 * - Test 1: Outside Counsel honest directory emails with zero .example.* placeholders (BUG-01),
 *   Cause List court/item persistence across reload & PDF parity (BUG-02), Official Cause List
 *   clean empty default court (BUG-03), and Cause List long notes clamping with Read more
 *   expansion dialog (BUG-10).
 * - Test 2: Workspace Active Alerts offset pagination (Load more alerts), unread badge sync,
 *   cause-list alert deep-link without DHC homepage redirect (BUG-03), authenticated order
 *   source proxy without raw partner URLs (BUG-04, BUG-05), Related Matters strict input
 *   validation (BUG-06), and Matter Portfolio Report clean PDF header without duplicate
 *   Columns subtitle (BUG-07).
 * - Test 3: Scratch Draft meaningful-text validation (BUG-08), Notices listing balanced column
 *   layout (BUG-09), Vaults validation (BUG-11), duplicate 409 guard (BUG-12), RBAC deletion
 *   preserving linked Matter (BUG-13), Source Verification Drawer non-overlapping sticky toolbar
 *   and full-page document view (BUG-14), and Approved Firm Clause Bank validation (BUG-15).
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
const body = (): typeof import("./aishwarya-2026-12-23-bugs.body.cjs") =>
  require("./aishwarya-2026-12-23-bugs.body.cjs");

test(
  "Outside Counsel honest directory emails, Cause List court and item persistence with long note expansion, and Official Cause List clean default court",
  async ({ page, request }) =>
    body().outsideCounselCauseListPersistenceLongNotesAndOfficialDefault({ page, request }),
);

test(
  "Workspace Active Alerts pagination and authenticated order source viewer, Related Matters strict input validation, and Matter Portfolio Report clean PDF header",
  async ({ page, request }) =>
    body().activeAlertsPaginationRelatedSearchValidationAndPortfolioPdf({ page, request }),
);

test(
  "Scratch Draft and Approved Clause text validation, Notices listing balanced layout, and Vaults validation duplicate guard RBAC deletion and source verification layout",
  async ({ page, request, browser }) =>
    body().draftsNoticesVaultsAndClauseValidation({ page, request, browser }),
);
