/**
 * Hari 2026-06-23 workbook regressions.
 *
 * BUG-001: New Matter District Court hierarchy must expose the India.gov
 * Delhi district court directory, including entries absent from the original
 * LW-S4 seed.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-06-23-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-06-23-bugs.body.cjs") => require("./hari-2026-06-23-bugs.body.cjs");

test.describe("Hari 2026-06-23 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Add Matter can select every Delhi District Court complex", async ({
    page,
  }) => body().bug001AddMatterCanSelect({ page }));
});
