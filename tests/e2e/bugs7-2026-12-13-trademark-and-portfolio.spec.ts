/**
 * Bugs (7) E2E regression suite — Trademark Docket, Documents, Filing, Governance,
 * Evidence, Incidents, Access, Portfolio Dates, Export & Imports (2026-12-13).
 *
 * Covers BUG-001..BUG-020:
 * - Sidebar non-link brand mark (BUG-012)
 * - Nice class listbox scrollbar interaction (BUG-005)
 * - Trademark application identifier validation & duplicate warning/override (BUG-004, BUG-001)
 * - Trademark docket Portfolio search bar (BUG-002)
 * - Document upload metadata validation & bulk reclassification preview (BUG-006, BUG-011)
 * - Filing record evidence dropdown, ref/date validation & transaction edit (BUG-008)
 * - Lifecycle transition validation (BUG-007)
 * - Matter evidence intake live accept vs unlinked reject (BUG-009)
 * - Hearing mode conditional Virtual hearing link (BUG-010)
 * - Calendar versions compact hidden-scrollbar container (BUG-016)
 * - Chain of title, obligations & multi-currency IP cost validation (BUG-013, BUG-014, BUG-015)
 * - Deadline incident review switching & per-incident isolation (BUG-019)
 * - Active IP access grant inline edit & update_grant preview (BUG-020)
 * - Portfolio date ordering validation, auto-download export & separate XLSX/CSV imports (BUG-003, BUG-018, BUG-017)
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/external-journey-loaders";
import "./support/ip-document-taxonomy";
import "./support/local-python-fixture";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugs7-2026-12-13-trademark-and-portfolio.body.cjs") =>
  require("./bugs7-2026-12-13-trademark-and-portfolio.body.cjs");

test(
  "Sidebar brand mark stays in app, Nice class picker scrolls cleanly, trademark identifier validation and duplicate override work, and portfolio search filters dockets",
  async ({ page, request }) => body().sidebarBrandNiceClassValidationDuplicateAndPortfolioSearch({ page, request }),
);

test(
  "IP document upload validation, bulk classification preview, filing record document dropdown and transaction corrections, and lifecycle validation",
  async ({ page, request }) => body().documentsValidationBulkPreviewFilingRecordAndLifecycle({ page, request }),
);

test(
  "Matter evidence unlinked rejection, physical hearing link hiding, compact calendar versions, title obligation and cost validation, incident switching, and access grant editing",
  async ({ page, request }) => body().evidenceHearingsCalendarsTitleObligationsCostsIncidentsAndAccess({ page, request }),
);

test(
  "Portfolio renewal date ordering validation, automatic export download, and separate XLSX and CSV portfolio imports",
  async ({ page, request }) => body().portfolioDatesValidationAutoExportAndSeparateCsvXlsxImports({ page, request }),
);
