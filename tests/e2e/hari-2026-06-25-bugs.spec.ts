/**
 * Hari 2026-06-25 workbook regressions.
 *
 * BUG-001: New Matter Consumer Forum hierarchy must expose every e-Jagriti
 * state/UT jurisdiction and the DCDRC rows for the selected state, with an
 * explicit uncatalogued DCDRC fallback instead of silently blocking creation.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-06-25-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-06-25-bugs.body.cjs") => require("./hari-2026-06-25-bugs.body.cjs");

test.describe("Hari 2026-06-25 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Add Matter supports all Consumer Forum states, DCDRC rows, and fallback", async ({
    page,
  }) => body().bug001AddMatterSupportsAll({ page }));
});
