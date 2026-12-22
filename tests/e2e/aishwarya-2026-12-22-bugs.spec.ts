/**
 * Aishwarya 22 Dec 2026 Bug List, Bulk Order Import Enhancement, Court Enhancements,
 * and Player2 MoM E2E regression suite (15 items: BUG-01..BUG-08 excl. 05, IMP-001,
 * ENH-001..ENH-004, P2-001..P2-003).
 *
 * Dual-mode (local App CI / Docker with ephemeral tenant bootstrap + live
 * production against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is set):
 * - Test 1: Cause List visible Action header & dedicated Notes column PDF (BUG-01, BUG-02),
 *   Official Cause List sync & versioned ingest (ENH-004), collapsible More sidebar accordions
 *   & hidden scrollbar (BUG-03), Bulk Upload Status vertical alignment (BUG-04), Research
 *   Markdown handoff (BUG-06), Task assignment email notification (BUG-07), and Workflows
 *   inline validation (BUG-08).
 * - Test 2: Related Matters cascading Indian court search & explicit deduplicated import
 *   (ENH-001), Active Alerts Centre filters/actions/rules (ENH-002), courtroom VC resolution
 *   (ENH-003), Case Tracking Bulk Order Import UI/API (IMP-001), and eCourts status sync
 *   posture (P2-001).
 * - Test 3: Outside Counsel Indian lawyers & law firms search (P2-002), Matter Portfolio
 *   Report customisable ON/OFF columns with PDF/XLSX/CSV export parity (P2-003), and
 *   mobile 393x851 layout responsiveness.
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
const body = (): typeof import("./aishwarya-2026-12-22-bugs.body.cjs") =>
  require("./aishwarya-2026-12-22-bugs.body.cjs");

test(
  "Cause List Action header and dedicated Notes column PDF, Official Cause List sync, collapsible More sidebar accordions, Bulk Upload Status alignment, and Workflows inline validation",
  async ({ page, request }) =>
    body().causeListActionNotesSidebarImportsAndWorkflows({ page, request }),
);

test(
  "Related Matters cascading court search and deduplicated import, Active Alerts Centre filters and actions, courtroom VC link resolution, and Case Tracking bulk order import",
  async ({ page, request }) =>
    body().relatedMattersActiveAlertsVcLinksAndBulkOrderImport({ page, request }),
);

test(
  "Outside Counsel Indian lawyers directory search, Matter Portfolio Report customisable columns with PDF Excel CSV exports, and mobile responsiveness",
  async ({ page, request, browser }) =>
    body().outsideCounselPortfolioReportAndMobile({ page, request, browser }),
);
