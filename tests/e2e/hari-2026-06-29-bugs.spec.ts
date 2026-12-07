/**
 * Hari 2026-06-29 workbook regressions.
 *
 * BUG-002: "Court name contains" must submit the partial court name and render
 * matching authorities instead of behaving like an exact court-name filter.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-06-29-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-06-29-bugs.body.cjs") => require("./hari-2026-06-29-bugs.body.cjs");

test.describe("Hari 2026-06-29 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-002: Research submits partial court filter and renders matching authority", async ({
    page,
  }) => body().bug002ResearchSubmitsPartialCourt({ page }));
});
