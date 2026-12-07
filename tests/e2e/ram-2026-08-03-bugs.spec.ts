import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-08-03-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-08-03-bugs.body.cjs") => require("./ram-2026-08-03-bugs.body.cjs");

test.describe("Ram 2026-08-03 saved research source actions", () => {
  test("IPLF-003C/004B preserves source state and reports defects at 360px", async ({
    page,
  }) => body().iplf003c004bPreservesSourceState({ page }));
});
