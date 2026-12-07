/**
 * Hari 2026-05-31 bug sheet regressions.
 *
 * These specs lock the *user-visible* failure modes that made BUG-042 (case
 * search) and BUG-049 (statutes legal-update watchlist) read as "broken /
 * unreliable" even though the backend was responding. The root cause of the
 * reopens was silent failure: a configured search that returned zero rows
 * rendered nothing, and a watchlist create/run that errored showed no message.
 *
 * Provider calls are stubbed at the network boundary (page.route) so the full
 * UI workflow is exercised deterministically without a live eCourtsIndia
 * credential. Live-data verification is tracked separately (token-blocked).
 *
 * Covers:
 * - BUG-042: configured search with zero results shows an explicit empty state.
 * - BUG-042: a provider error renders the backend `detail` verbatim (not a
 *   hard-coded "check configuration" string that hides the real reason).
 * - BUG-049: a failed watchlist create renders the backend `detail` verbatim.
 * - BUG-049: a successful watchlist create persists and appears in the list.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-05-31-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-05-31-bugs.body.cjs") => require("./hari-2026-05-31-bugs.body.cjs");

test.describe("Hari 2026-05-31 case tracking + statutes silent-failure regressions", () => {
  test.setTimeout(120_000);

  test("BUG-042: configured search with zero results shows an explicit empty state", async ({
    page,
  }) => body().bug042ConfiguredSearchWithZero({ page }));

  test("BUG-042: provider error renders the backend detail verbatim", async ({
    page,
  }) => body().bug042ProviderErrorRendersThe({ page }));

  test("BUG-049: failed watchlist create renders the backend detail verbatim", async ({
    page,
  }) => body().bug049FailedWatchlistCreateRenders({ page }));

  test("BUG-049: successful watchlist create persists into the list", async ({
    page,
  }) => body().bug049SuccessfulWatchlistCreatePersists({ page }));
});
