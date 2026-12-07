import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when google-workspace-oauth-reauthorization-2026-10-07.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./google-workspace-oauth-reauthorization-2026-10-07.body.cjs") => require("./google-workspace-oauth-reauthorization-2026-10-07.body.cjs");

test.describe("Google Workspace reauthorization does not expire CaseOps login", () => {
  test("Gmail 409 keeps the user in the mailbox and offers reconnect", async ({ page }) => body().gmail409KeepsTheUserIn({ page }));

  test("Drive 409 keeps the user in the review queue and offers reconnect", async ({ page }) => body().drive409KeepsTheUserIn({ page }));
});
