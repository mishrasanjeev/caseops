/**
 * Aishwarya 16 Dec 2026 Bug List E2E regression suite (`BUG-01`–`BUG-12`).
 *
 * Dual-mode (local App CI with ephemeral tenant bootstrap + live production
 * against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is provided):
 * - Test 1: Find Authorities Marathi/Hindi OCR hygiene (BUG-01), Back
 *   navigation query/filter/results retention (BUG-02), Citation accuracy &
 *   strict case-type prefix matching (BUG-04), Party Mode poisoned-title
 *   rejection (BUG-05), Court Mode Madras HC caption recovery & eCourts URL
 *   stripping (BUG-06), and Act/Section strict provision boundaries &
 *   language script filtering (BUG-07).
 * - Test 2: Matters Active vs Disposed tabs (BUG-08), Mailbox newest-first
 *   sorting (BUG-09) and attachment preview/download (BUG-10), eCourts
 *   scheduled sync visibility (BUG-11), and Smart Sentence case consistency
 *   (BUG-03).
 * - Test 3: Generalized repeated-entity synchronization across multiple
 *   drafting templates and subsequent revisions (BUG-12) plus mobile
 *   responsiveness (393x851).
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
const body = (): typeof import("./aishwarya-2026-12-16-bugs.body.cjs") =>
  require("./aishwarya-2026-12-16-bugs.body.cjs");

test(
  "Find Authorities Indic OCR hygiene, back-navigation filter retention, citation accuracy, party hygiene, court captions, and statute language filters",
  async ({ page, request }) => body().authoritySearchHygieneAndBackRetention({ page, request }),
);

test(
  "Matters Active and Disposed tabs, Mailbox newest-first ordering and attachment preview/download, and case tracking sync",
  async ({ page, request }) => body().mattersTabsMailboxAndCaseTracking({ page, request }),
);

test(
  "Draft body multi-entity synchronization across templates and revisions with mobile responsiveness",
  async ({ page, request, browser }) => body().draftEntitySyncAcrossTemplatesAndMobile({ page, request, browser }),
);
