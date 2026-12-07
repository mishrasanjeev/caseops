import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-08-01-bugs.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when ram-2026-08-01-bugs.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-08-01-bugs.body.cjs") => require("./ram-2026-08-01-bugs.body.cjs");

test.describe("Ram 2026-08-01 IP law firm slices", () => {
  test.setTimeout(120_000);

  test("IP docket creates a validated trademark and keeps every grouped action visible at 360px", async ({
    page,
  }) => body().ipDocketCreatesAValidatedTrademark({ page }));

  test("linked Matter evidence, obligations, coverage, and reconciliation complete through the browser", async ({ page }) => body().linkedMatterEvidenceObligationsCoverageAnd({ page }));
});
