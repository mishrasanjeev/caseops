/**
 * Hari 2026-05-30 bug sheet regressions.
 *
 * Covers:
 * - BUG-042/043: case tracking inputs remain usable when provider calls are
 *   blocked, and configured search supports party/name query plus bookmark flow.
 * - BUG-024: Research no longer renders or fetches the removed Judgment Alerts
 *   submodule.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-05-30-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-05-30-bugs.body.cjs") => require("./hari-2026-05-30-bugs.body.cjs");

test.describe("Hari 2026-05-30 case tracking and research regressions", () => {
  test.setTimeout(120_000);

  test("BUG-042: disabled provider still allows typing but blocks provider calls", async ({
    page,
  }) => body().bug042DisabledProviderStillAllows({ page }));

  test("BUG-042/043: configured search supports name query and bookmark updates", async ({
    page,
  }) => body().bug042043ConfiguredSearchSupports({ page }));

  test("BUG-024: Research does not render or fetch Judgment Alerts", async ({
    page,
  }) => body().bug024ResearchDoesNotRender({ page }));
});
