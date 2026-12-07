/**
 * Hari 2026-06-27 workbook regressions.
 *
 * BUG-001: Context Research must suppress low-quality OCR authority cards when
 * readable authorities match the same natural-language query.
 * BUG-002: Research filter changes must not disable or auto-fire Search before
 * the user submits, in both keyword and contextual modes.
 *
 * Case-reopening audit: a disposed matter must remain disposed after reload.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-06-27-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-06-27-bugs.body.cjs") => require("./hari-2026-06-27-bugs.body.cjs");

test.describe("Hari 2026-06-27 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Context Research suppresses unreadable OCR authority cards", async ({
    page,
  }) => body().bug001ContextResearchSuppressesUnreadable({ page }));

  for (const mode of ["keyword", "contextual"] as const) {
    test(`BUG-002: filter changes keep Search enabled in ${mode} mode`, async ({
      page,
    }) => body().bug002FilterChangesKeepSearch({ page }, { mode }));
  }

  test("case-reopening audit: disposed matter remains disposed after reload", async ({
    page,
  }) => body().caseReopeningAuditDisposedMatterRemains({ page }));
});
