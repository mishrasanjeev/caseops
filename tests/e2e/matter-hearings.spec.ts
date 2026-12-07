/* Sprint: Codex gap audit #6 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when matter-hearings.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when matter-hearings.body.cjs calls it.
import "./support/helpers";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./matter-hearings.body.cjs") => require("./matter-hearings.body.cjs");

test.describe("Matter hearings (BUG-004 manual schedule)", () => {
  test.setTimeout(120_000);

  test("schedule hearing via UI, see it in Scheduled hearings", async ({
    page,
  }) => body().scheduleHearingViaUiSeeIt({ page }));
});
