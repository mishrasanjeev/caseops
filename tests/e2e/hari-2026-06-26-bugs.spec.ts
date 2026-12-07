/**
 * Hari 2026-06-26 workbook regressions.
 *
 * BUG-001: Context Research must not expose unreadable OCR cards for
 * natural-language Section 138 / Section 142 cheque-dishonour searches when
 * a readable authority exists.
 * BUG-002: New Matter must reject matter codes with spaces or special
 * characters before submit.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-06-26-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-06-26-bugs.body.cjs") => require("./hari-2026-06-26-bugs.body.cjs");

test.describe("Hari 2026-06-26 bugs", () => {
  test.setTimeout(120_000);

  test("BUG-001: Context Research suppresses low-quality OCR cards for cheque dishonour query", async ({
    page,
  }) => body().bug001ContextResearchSuppressesLow({ page }));

  test("BUG-002: New Matter rejects invalid matter code before API submission", async ({
    page,
  }) => body().bug002NewMatterRejectsInvalid({ page }));
});
