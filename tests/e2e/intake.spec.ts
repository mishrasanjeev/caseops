/* Sprint: Codex gap audit #6 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when intake.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./intake.body.cjs") => require("./intake.body.cjs");

test.describe("Intake queue (§4 intake)", () => {
  test.setTimeout(120_000);

  test("file intake via API, triage to triaging, promote to matter", async ({
    page,
  }) => body().fileIntakeViaApiTriageTo({ page }));
});
