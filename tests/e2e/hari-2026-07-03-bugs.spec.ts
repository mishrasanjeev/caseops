import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-07-03-bugs.body.cjs calls it.
import "./support/helpers";
// Loaded with the spec so failures inside it keep source maps when hari-2026-07-03-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-07-03-bugs.body.cjs") => require("./hari-2026-07-03-bugs.body.cjs");

test.describe("Hari 2026-07-03 bugs", () => {
  test.setTimeout(150_000);

  test("BUG-003/004/005: matter edit, bulk document ZIP, and notice template", async ({
    page,
  }) => body().bug003004005MatterEdit({ page }));
});
