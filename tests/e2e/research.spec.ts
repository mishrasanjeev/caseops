/* Sprint: Codex gap audit #6 */
import { test } from "@playwright/test";
import { noPaidProviderHeaders } from "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when research.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./research.body.cjs") => require("./research.body.cjs");

test.use({ extraHTTPHeaders: noPaidProviderHeaders });

test.describe("Research page (§4.2)", () => {
  test.setTimeout(90_000);

  test("search query renders result cards or the empty-state", async ({
    page, request: api,
  }) => body().searchQueryRendersResultCardsOr({ page, request: api }));
});
