/* Sprint: Codex gap audit #6 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when contracts-detail.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./contracts-detail.body.cjs") => require("./contracts-detail.body.cjs");

test.describe("Contract detail workspace (§4.4)", () => {
  test.setTimeout(120_000);

  test("create contract via API, switch through each tab", async ({ page }) => body().createContractViaApiSwitchThrough({ page }));
});
