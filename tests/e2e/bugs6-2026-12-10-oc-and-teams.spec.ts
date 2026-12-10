/**
 * Bugs (6) regression & enhancement E2E suite — Outside Counsel & Team Management.
 *
 * Covers:
 * 1. BUG-064, BUG-065, BUG-066, BUG-068 (desktop + mobile): Active Counsel KPIs,
 *    profile detail & in-place edit, create/edit field validation, and Active/Archive toggle.
 * 2. Outside Counsel Enhancement (§3–§9, tests 1–11 & 16–18): multi-task portal invite,
 *    Can Upload permission guard, separate OC portal browser context, multi-file upload,
 *    preview, single-use replace, pre-submission invisibility, Submit for Review,
 *    Matter Documents labeling, Request Changes -> v2 resubmit -> Approve (zero duplicates),
 *    exact dashboard task counts, and grant revocation.
 * 3. Outside Counsel Enhancement (§10–§11, tests 12–15) + BUG-045 + BUG-067:
 *    Draft Invoice Edit & lock after issuance, OC invoice Pending Claims -> Approve & Issue ->
 *    Approved Spend -> Overpayment guard & Partial/Final payments -> Reject, Revise, and Void.
 * 4. BUG-097, BUG-098, Team Management (§3, §8, desktop + mobile): Create Team Name/Slug/Duplicate
 *    validations, Team Details 6 tabs, Bulk Assign Matters, MatterTeamPicker immediate update
 *    without page refresh, and Employee directory teams view.
 * 5. Team Management (§4–§7, §10): Delegated Team Leader member controls, privilege boundaries,
 *    automatic matter access inheritance, and safe removal preserving direct & other-team access.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside support helpers keep source maps when the run-only body calls them.
import "./support/cost-controls";
import "./support/retire-records";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugs6-2026-12-10-oc-and-teams.body.cjs") =>
  require("./bugs6-2026-12-10-oc-and-teams.body.cjs");

test.use({
  trace: "off",
  screenshot: "off",
  video: "off",
  storageState: { cookies: [], origins: [] },
});
test.describe.configure({ retries: 0 });

test(
  "Outside Counsel Active Counsel dashboard, profile detail & edit, field validation, and Active/Archive status toggle [mobile]",
  async ({ page, request }, testInfo) =>
    body().ocDashboardProfileEditAndArchive({ page, request }, testInfo),
);

test(
  "Outside Counsel Enhancement multi-task portal invite, permission guard, OC portal multi-file upload, single-use replace, Submit for Review, Matter Documents label, Request Changes v2, Approve, and exact task dashboard counts",
  async ({ page, browser, request }, testInfo) =>
    body().ocEnhancementMultiTaskPortalAndReview({ page, browser, request }, testInfo),
);

test(
  "Outside Counsel Invoice Pending Claims -> Issue -> Approved Spend -> Partial & Final Payments -> Reject/Void/Revise and Draft Invoice Edit lock after issuance",
  async ({ page, browser, request }, testInfo) =>
    body().ocInvoiceLifecycleAndDraftEditLock({ page, browser, request }, testInfo),
);

test(
  "Team Management Create Team Name/Slug/Duplicate validations, Team Details 6 tabs, Bulk Assign Matters, MatterTeamPicker immediate update without refresh, and Employee directory teams view [mobile]",
  async ({ page, request }, testInfo) =>
    body().teamCreateDetailsBulkAssignPickerAndDirectory({ page, request }, testInfo),
);

test(
  "Team Management delegated Team Leader member controls, privilege boundaries, automatic matter access inheritance, and safe removal preserving direct/other-team access",
  async ({ page, browser, request }, testInfo) =>
    body().teamLeaderDelegationInheritanceAndSafeRemoval({ page, browser, request }, testInfo),
);
