import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when bulk-matter-creation.body.cjs calls it.
import "./support/helpers";
// Loaded with the spec so failures inside it keep source maps when bulk-matter-creation.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bulk-matter-creation.body.cjs") => require("./bulk-matter-creation.body.cjs");

test.describe.serial("Bulk matter creation", () => {
  test.beforeAll(async () => body().beforeAll());

  test.afterAll(async () => body().afterAll());

  test("owner validates partial input, downloads errors, imports valid rows, and reopens history", async ({
    page,
  }) => body().ownerValidatesPartialInputDownloadsErrors({ page }));

  test("viewer cannot use the bulk-import workflow", async ({ page }) => body().viewerCannotUseTheBulkImport({ page }));
});
