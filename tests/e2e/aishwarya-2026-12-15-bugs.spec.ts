/**
 * Aishwarya 15 Dec 2026 Bug List E2E regression suite (`BUG-01`–`BUG-16`).
 *
 * Dual-mode (local App CI with ephemeral tenant bootstrap + live production
 * against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is provided):
 * - Test 1: IP terminal docket preservation & read-only lifecycle history
 *   (BUG-01), Matter evidence intake hidden scrollbar (BUG-12), Proceedings
 *   field-level validation (BUG-14), downloadable XLSX/CSV import templates +
 *   unified Validate file (BUG-15), and Recent exports cleanup (BUG-16).
 * - Test 2: Find Authorities Context sufficiency validation, Citation, Party,
 *   Court display-title hygiene, Act/Section mode parsing, cross-ID dedup,
 *   and OCR/CID artifact suppression & notices (BUG-03..BUG-09).
 * - Test 3: Draft Body client-name auto-replacement (BUG-10), Matter List
 *   compact claim amounts & constrained columns (BUG-11), Shared Teams Grant
 *   button layout alignment (BUG-13), Smart Sentence case labels (BUG-02),
 *   and mobile responsiveness (393x851).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/ip-document-taxonomy";
import "./support/local-python-fixture";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./aishwarya-2026-12-15-bugs.body.cjs") =>
  require("./aishwarya-2026-12-15-bugs.body.cjs");

test(
  "IP terminal docket preservation, read-only lifecycle history, evidence scrollbar, proceedings validation, import templates, and portfolio exports cleanup",
  async ({ page, request }) => body().ipLifecycleTemplatesExportsAndEvidence({ page, request }),
);

test(
  "Find Authorities Context validation, Citation, Party, Court title hygiene, Act and Section mode, deduplication, and OCR artifact notices",
  async ({ page, request }) => body().authoritySearchModesAndHygiene({ page, request }),
);

test(
  "Draft body client-name auto-replacement, Matter List compact claims, Shared Teams layout alignment, Smart Sentence case, and mobile responsiveness",
  async ({ page, request, browser }) => body().draftSyncMatterTableTeamsAndMobile({ page, request, browser }),
);
