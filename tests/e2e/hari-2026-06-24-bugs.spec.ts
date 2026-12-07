/**
 * Hari 2026-06-24 workbook regressions.
 *
 * BUG-001: New Matter District Court hierarchy must expose every official
 * India.gov state/UT jurisdiction and must still allow "Other" fallback when
 * a district court is not in the catalog.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-06-24-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-06-24-bugs.body.cjs") => require("./hari-2026-06-24-bugs.body.cjs");

test.describe("Hari 2026-06-24 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Add Matter supports all district states and uncatalogued district court fallback", async ({
    page,
  }) => body().bug001AddMatterSupportsAll({ page }));
});
