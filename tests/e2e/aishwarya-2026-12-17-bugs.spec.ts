/**
 * Aishwarya 17 Dec 2026 Bug List E2E regression suite (`BUG-01`–`BUG-08`).
 *
 * Dual-mode (local App CI / Docker with ephemeral tenant bootstrap + live
 * production against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is set):
 * - Test 1: Find Authorities Marathi/Hindi OCR quality notices & title hygiene
 *   (BUG-01), number-only partial case-number vs full typed exact match
 *   classification (BUG-02), and Court Mode actual High Court case-name
 *   resolution across Madras/Calcutta/Allahabad/Bombay/Karnataka HCs (BUG-03).
 * - Test 2: Employee directory Add & Edit strict field-wise validation
 *   (BUG-04), CSV & XLSX bulk import validation parity with row/field errors
 *   (BUG-05), and sibling Custom Roles inline validation.
 * - Test 3: Trademark Portfolio search clear immediate reset (BUG-06), Matter
 *   Conflict Check five-record initial viewport with independent hidden
 *   scrollbar (BUG-07), and Smart Sentence case consistency (BUG-08) plus
 *   mobile responsiveness (393x851).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/local-python-fixture";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./aishwarya-2026-12-17-bugs.body.cjs") =>
  require("./aishwarya-2026-12-17-bugs.body.cjs");

test(
  "Find Authorities Indic OCR quality notices, number-only partial case-number classification, and High Court caption resolution",
  async ({ page, request }) => body().authorityOcrPartialCaseAndCourtCaptions({ page, request }),
);

test(
  "Employee directory Add, Edit, and CSV/XLSX bulk import field-wise validation with Custom Roles parity",
  async ({ page, request }) => body().employeeAndBulkImportValidation({ page, request }),
);

test(
  "Trademark Portfolio search clear reset, Matter Conflict Check five-record hidden scrollbar, and Smart Sentence case consistency on desktop and mobile",
  async ({ page, request, browser }) => body().trademarkClearConflictScrollAndMobile({ page, request, browser }),
);
