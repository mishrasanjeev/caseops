/**
 * End-to-end Playwright regression suite for the 29 Dec 2026 Web, API, and
 * Backend-for-Mobile bug lists and parity enhancements:
 * - WEB-001: User Guide clean step-by-step workflows, zero JSX fragment leaks,
 *   and trailing-slash ?mode=guide/ synchronization
 * - WEB-002: Dedicated /app/court-reports Court Monitoring Pin Cards page,
 *   4-stat Pending/Disposed/Intake/Total counts, forum_level drilldown, and removal
 * - WEB-003: Case Tracking partial-detail search (court_name/state without case
 *   number or CNR) and Ready to search / Find matching case on incomplete bookmarks
 * - UDAY-5 & UDAY-6: Multi-turn Ask Workspace retrieval with combined [tenant, matter]
 *   scopes & stopword-heavy follow-ups plus durable async insights job tracking
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";
import "./support/run-id";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./dec29-2026-bugs-and-enhancements.body.cjs") =>
  require("./dec29-2026-bugs-and-enhancements.body.cjs");

test(
  "User Guide renders ordered steps without JSX artifacts and syncs trailing-slash mode query",
  async ({ page }) =>
    body().userGuideOrderedStepsWithoutJsxArtifacts({ page }),
);

test(
  "Court monitoring pin cards page creates displays counts drills down and removes cards",
  async ({ page }) =>
    body().courtMonitoringPinCardsLifecycle({ page }),
);

test(
  "Case Tracking accepts partial court and state search and exposes Find matching case on incomplete bookmarks",
  async ({ page }) =>
    body().caseTrackingPartialSearchAndIncompleteBookmarkLookup({ page }),
);

test(
  "Ask Workspace keeps explicit matter scope across multi-turn follow-up queries and tracks async insights jobs",
  async ({ page }) =>
    body().askWorkspaceMatterScopeContinuityAndAsyncInsights({ page }),
);
