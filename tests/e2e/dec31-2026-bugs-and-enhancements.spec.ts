/**
 * End-to-end Playwright regression suite for the 31 Dec 2026 Web & Mobile
 * bug workbooks (BUG-001..BUG-004 and MOB-016..MOB-017 API/Web contracts):
 * - BUG-001: IP top navigation exposes all 8 secondary IP modules via "More IP"
 *   dropdown without pushing primary tabs out of the unscrolled desktop viewport
 *   and stays responsive without horizontal overflow on phone viewports.
 * - BUG-002 & BUG-004: DateInput preserves DD-MM-YYYY separators during manual
 *   typing (e.g. 31-12-2026 and 15012026 -> 15-01-2026), and New Matter dialog
 *   exposes Filing number + eCourts lookup that populates blank fields without
 *   clobbering manually entered values.
 * - BUG-003 & MOB-016/017: Cause List preview and PDF export populate matched
 *   court number, judge name, and item number from Official Cause Lists and
 *   linked TrackedCase snapshots, and Contracts AI clause extraction & playbook
 *   comparison endpoints succeed cleanly.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";
import "./support/local-python-fixture";
import "./support/run-id";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./dec31-2026-bugs-and-enhancements.body.cjs") =>
  require("./dec31-2026-bugs-and-enhancements.body.cjs");

test(
  "IP top navigation exposes secondary IP modules via More IP dropdown across desktop and phone viewports",
  async ({ page }) =>
    body().ipTopNavigationMoreIpDropdownDesktopAndPhone({ page }),
);

test(
  "DateInput retains DD-MM-YYYY separators during manual typing and New Matter eCourts lookup populates blank fields",
  async ({ page }) =>
    body().dateInputManualDdMmYyyyAndNewMatterEcourtsLookup({ page }),
);

test(
  "Cause List preview and PDF export populate matched court, judge, and item numbers and contracts AI endpoints succeed",
  async ({ page }) =>
    body().causeListAutoRetrievalPdfAndContractsAiEndpoints({ page }),
);
