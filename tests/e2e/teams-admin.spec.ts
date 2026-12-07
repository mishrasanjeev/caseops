/* Sprint: Codex gap audit #6 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when teams-admin.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./teams-admin.body.cjs") => require("./teams-admin.body.cjs");

test.describe("Teams admin (Sprint 8c)", () => {
  test("create team via API, see row, delete, confirm removal", async ({
    page,
  }) => body().createTeamViaApiSeeRow({ page }));
});
