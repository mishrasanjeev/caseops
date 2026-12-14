/**
 * Bugs (8) E2E regression suite — Core Workflows, Global DD-MM-YYYY Dates,
 * Overdue Task Escalation, Completed Hearings, Mailbox, Drive, Workspace
 * Registration, Tenant Playbook Scope, Predictive Intelligence, and Teams
 * (2026-12-14).
 *
 * Covers AISH-01..AISH-07, AISH-11, UDAY-01, UDAY-02, UDAY-04, UDAY-07:
 * - Recently opened matters per-user ordering on open (AISH-01)
 * - Global DD-MM-YYYY create/edit/display without native date inputs or day/month reversal (AISH-02)
 * - Task past due date rejection inline & API 422 (AISH-03)
 * - Automated overdue task reassignment to Admin preserving completed tasks (AISH-04)
 * - Completed hearings read-only UI and API 409 lock (AISH-05)
 * - Mailbox clickable attachments with Preview & Download (UDAY-01)
 * - Drive read-only preview without Download button (UDAY-02)
 * - New workspace form validation parity before OTP (UDAY-04)
 * - Tenant contract playbook workspace-scope guidance and contract type selector (AISH-06)
 * - Predictive intelligence hides raw internal run/snapshot UUIDs (AISH-07)
 * - Admin teams name/slug validation and delete confirmation dialog (AISH-11, UDAY-07)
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
const body = (): typeof import("./bugs8-2026-12-14-core-and-dates.body.cjs") =>
  require("./bugs8-2026-12-14-core-and-dates.body.cjs");

test(
  "Recently opened matters reorder on open and global DD-MM-YYYY dates validate and round-trip without reversal",
  async ({ page, request }) => body().recentlyOpenedMattersAndGlobalDates({ page, request }),
);

test(
  "Task past due date rejection, automated overdue Admin escalation, and read-only completed hearings",
  async ({ page, request }) => body().taskPastDueDateOverdueEscalationAndCompletedHearings({ page, request }),
);

test(
  "Mailbox attachment controls, Drive read-only preview, New workspace validation, tenant playbook scope, predictive signals, and team creation and deletion",
  async ({ page, browser, request }) =>
    body().mailboxDriveWorkspaceValidationPlaybookPredictiveAndTeams({ page, browser, request }),
);
