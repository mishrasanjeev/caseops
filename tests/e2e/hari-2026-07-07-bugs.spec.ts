import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-07-07-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-07-07-bugs.body.cjs") => require("./hari-2026-07-07-bugs.body.cjs");

test.describe("Hari 2026-07-07 conflict-check bug regressions", () => {
  test.setTimeout(180_000);

  test("client-backed conflict scan stays usable but does not block activation", async ({
    page,
  }) => body().clientBackedConflictScanStaysUsable({ page }));
});
