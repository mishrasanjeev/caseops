/**
 * BUG-032 (Hari 2026-05-09) — manual court-order create from the
 * matter Hearings page, local-app Playwright regression.
 *
 * Symptom: at /app/matters/{id}/hearings, the Orders-on-file card
 * had no Add-order affordance. Court-sync was the only path that
 * produced MatterCourtOrder rows, so the documents page Linked-
 * order selector was effectively unavailable for any matter that
 * hadn't been court-synced.
 *
 * What this spec proves on the local app config:
 *   1. POST /api/matters/{id}/court-orders is mounted (NOT 404).
 *   2. End-to-end metadata-only create succeeds and the new order
 *      appears in the workspace `court_orders` array (which is what
 *      the documents-page Linked-order selector feeds from).
 *   3. The hearings page renders the Add-order trigger (header +
 *      empty state) for a fresh matter with no orders.
 *
 * Full UI happy-path through the dialog (open → fill → submit) is
 * covered by the vitest test against the page; the local Playwright
 * here proves the route + UI mounting on the deployed bundle.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-05-09-bug-032.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-05-09-bug-032.body.cjs") => require("./hari-2026-05-09-bug-032.body.cjs");

test.describe("BUG-032 Hari 2026-05-09 — court-order manual create", () => {
  test.setTimeout(120_000);

  test("BUG-032 (API): POST /api/matters/{id}/court-orders creates an order and surfaces in workspace", async () => body().bug032ApiPostApiMatters());

  test("BUG-032 (UI): Hearings page Orders-on-file card mounts the Add-order trigger", async ({
    page,
  }) => body().bug032UiHearingsPageOrders({ page }));
});
