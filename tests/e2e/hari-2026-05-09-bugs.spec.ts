/**
 * Hari 2026-05-09 P1 batch — end-to-end regressions.
 *
 * One spec per bug. Tests run against the local Playwright app config
 * (`playwright.app.config.ts`) by default and can be retargeted at the
 * deployed surface by setting BASE_URL / API_BASE_URL.
 *
 * Bugs:
 * - BUG-032 (separate spec block): matter hearings → upload order →
 *   document Linked Order list (added in a follow-up commit alongside
 *   the create-order endpoint).
 * - BUG-033 (separate spec block): /account/setup + /account/reset-password
 *   frontend pages exist and complete the workflow.
 * - BUG-034 (this commit): admin/roles non-delegable capabilities are
 *   disabled in the UI and the API rejects them with 403.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-05-09-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-05-09-bugs.body.cjs") => require("./hari-2026-05-09-bugs.body.cjs");

test.describe("Hari 2026-05-09 P1 regressions", () => {
  test.setTimeout(120_000);

  // ----------------------------------------------------------------
  // BUG-034 — Custom role create returns 403 when protected
  // capabilities (email_templates:manage / portal:invite /
  // portal:manage_grants) are selected. Backend rejection is correct;
  // the UI must disable these capabilities BEFORE submit and explain
  // why.
  //
  // Two independent assertions:
  // 1. API: catalog flags the three capabilities as
  //    custom_role_delegable=false with a protected_reason, and the
  //    create endpoint returns 403 if any is included in the payload.
  // 2. UI: at /app/admin/roles, the three capability checkboxes are
  //    rendered disabled with the protected reason visible.
  // ----------------------------------------------------------------
  test("BUG-034 (API): catalog flags non-delegable caps and create rejects with 403", async () => body().bug034ApiCatalogFlagsNon());

  test("BUG-034 (UI): protected capabilities are disabled in admin/roles", async ({
    page,
  }) => body().bug034UiProtectedCapabilitiesAre({ page }));
});
