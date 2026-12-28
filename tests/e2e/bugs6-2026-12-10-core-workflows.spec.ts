/**
 * Bugs (6) E2E regression suite — Core Workflows (2026-12-10).
 *
 * Covers Cause List (BUG-001..004), Hearings dashboard desktop + mobile
 * (BUG-005, BUG-044), Matters tags & New/Edit matter validation (BUG-007..010),
 * Bulk upload/update Tags & auto-conflict hold (BUG-011, BUG-019), Clients KYC
 * & validation (BUG-013, BUG-047), Portfolio scroll & KPI deep links
 * (BUG-072, BUG-073), Matter Overview / Hearings / Timeline / Litigation
 * Intelligence / Compliance (BUG-012, BUG-014..017, BUG-024..026, BUG-031..033,
 * BUG-036..037, BUG-108..110), Tasks & Notices (BUG-018, BUG-028..030), and
 * Documents, File Q&A, Recommendations, Strategy & Communications
 * (BUG-006, BUG-020, BUG-022..023, BUG-027, BUG-034..035, BUG-038..044).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugs6-2026-12-10-core-workflows.body.cjs") =>
  require("./bugs6-2026-12-10-core-workflows.body.cjs");

test(
  "Cause list court filters, merged court-item edit, employee dropdown, and DD-MM-YYYY preview",
  async ({ page, request }) => body().causeListFiltersEditAndDates({ page, request }),
);

test(
  "Hearings dashboard hidden scroll, clean labels, and DD-MM-YYYY dates [mobile]",
  async ({ page }) => body().hearingsDashboardScrollAndMobile({ page }),
);

test(
  "Matters portfolio 47 tags dropdown, removed bulk-tag bar, New matter validation, multi-select tags, and Edit-only tag management",
  async ({ page, request }) => body().mattersTagsAndValidation({ page, request }),
);

test(
  "Bulk upload and bulk update templates include Tags column and auto-conflict hold workflow",
  async ({ page, request }) => body().bulkUploadAndUpdateTagsConflictHold({ page, request }),
);

test(
  "Clients KYC Verification required default, unverified client linking, and Add/Edit Client validation",
  async ({ page, request }) => body().clientsKycAndValidation({ page, request }),
);

test(
  "Portfolio independent 5-row hidden scrollbars and clickable summary cards with idle over 30d filter",
  async ({ page }) => body().portfolioScrollAndKpiLinks({ page }),
);

test(
  "Matter overview Last Court Order source, centered Run check, Upcoming/Completed hearing split, Edit/Complete hearing, Provenance, Reminders, Court order validation, Proceeding Intelligence, Save Note toast, and Compliance Review sync",
  async ({ page, request }) => body().matterOverviewHearingsAndCompliance({ page, request }),
);

test(
  "Tasks Edit/Delete/Reassign and Notices parity, 3-row hidden scroll, and Manage notice and links edit modal",
  async ({ page, request }) => body().tasksAndNoticesWorkflows({ page, request }),
);

test(
  "Documents mandatory upload fields, File Q&A full-width without chunk/score badges, AI Recommendations active state, Strategy title validation, and Communications descending order, Edit/Delete, and Compose attachment and email validation",
  async ({ page, request }) => body().documentsRecommendationsStrategyAndComms({ page, request }),
);
