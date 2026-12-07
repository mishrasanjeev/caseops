import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-08-02-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-08-02-bugs.body.cjs") => require("./ram-2026-08-02-bugs.body.cjs");

test.describe("Ram 2026-08-02 provider health and replay foundation", () => {
  test.setTimeout(120_000);

  test("health fails closed without a recent success and remains usable at 360px", async ({
    page,
  }) => body().healthFailsClosedWithoutARecent({ page }));

  test("IPLF-002B shows stale tracking evidence and health-gates refresh at 360px", async ({
    page,
  }) => body().iplf002bShowsStaleTrackingEvidence({ page }));
});
