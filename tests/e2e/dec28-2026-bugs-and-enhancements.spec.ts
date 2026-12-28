/**
 * End-to-end Playwright regression suite for the 28 Dec 2026 bug lists and enhancements:
 * - Aishwarya Bugs: A-BUG-001 (tooltips), A-BUG-002..004 (assistant action titles),
 *   A-BUG-005 (persistent chat attachments across turns/Hybrid/reload)
 * - Ram Enhancements: R-ENH-001 (User Guide / Need Help), R-ENH-002 (Research Auto Polish),
 *   R-ENH-003 (Contracts Archived section + Restore + History)
 * - Uday Bugs: U-1 (Edit Draft Title), U-2 (Finalize Court-Rules Confirmation & Clean PDF),
 *   U-3 (Clickable Open Tasks), U-4 (Matter Tasks Assignee Filter),
 *   U-6 (Case Tracking Independent Search & Non-Blocking CNR Hint),
 *   U-8 & U-9 (Notices Send via Email Preview/Confirm from Matter & Global Notices)
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";
import "./support/run-id";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./dec28-2026-bugs-and-enhancements.body.cjs") =>
  require("./dec28-2026-bugs-and-enhancements.body.cjs");

test(
  "Matter overview hover tooltips, clickable open tasks, and tasks assignee filter",
  async ({ page }) =>
    body().matterOverviewTooltipsClickableTasksAndAssigneeFilter({ page }),
);

test(
  "Ask Workspace User Guide help mode and persistent session attachments across turns and reload",
  async ({ page }) =>
    body().askWorkspaceGuideAndPersistentAttachments({ page }),
);

test(
  "Research Auto Polish reviews before applying and preserves citations",
  async ({ page }) =>
    body().researchAutoPolishReviewsAndPreservesCitations({ page }),
);

test(
  "Contracts terminated auto-archive, Archived tab, History tab, and Restore",
  async ({ page }) =>
    body().contractsTerminatedAutoArchiveHistoryAndRestore({ page }),
);

test(
  "Draft inline title editing and Finalize court-rules confirmation dialog",
  async ({ page }) =>
    body().draftInlineTitleEditAndFinalizeCourtRulesDialog({ page }),
);

test(
  "Case Tracking independent search criteria and non-blocking CNR hint",
  async ({ page }) =>
    body().caseTrackingIndependentSearchAndNonBlockingCnrHint({ page }),
);

test(
  "Notices delivery mode guidance and audited Send via email preview workflow",
  async ({ page }) =>
    body().noticesDeliveryGuidanceAndAuditedEmailPreview({ page }),
);
