/**
 * BUG-039 (Hari 2026-05-09) — Outlook bounded bulk sync, local-app
 * Playwright regression.
 *
 * What this proves on the local app config:
 *   1. POST /api/calendar/sync/outlook is mounted (NOT 404).
 *   2. Without a connected Outlook account the route returns 409 with
 *      an actionable detail — proves the disconnected state surface.
 *   3. With a clearly out-of-bounds range the route returns 400 —
 *      proves the bounded-sync guard.
 *   4. The calendar page renders the Outlook panel and the
 *      "Sync visible range to Outlook" button is NOT visible when
 *      no Outlook account is connected (UI mirrors the API state).
 *
 * Full happy-path (driving a real Microsoft Graph upsert) is covered
 * by `apps/api/tests/test_outlook_bulk_sync.py` against the
 * StubOutlookProvider fixture; a Playwright happy-path needs an
 * OAuth roundtrip which the local fixture does not expose. Backend
 * pytest is the strongest practical proof for the upsert path.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-05-09-outlook-sync.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-05-09-outlook-sync.body.cjs") => require("./hari-2026-05-09-outlook-sync.body.cjs");

test.describe("BUG-039 Hari 2026-05-09 — Outlook bulk sync", () => {
  test.setTimeout(60_000);

  test("BUG-039 (API): POST /api/calendar/sync/outlook returns 409 when no Outlook connection", async () => body().bug039ApiPostApiCalendar());

  test("BUG-039 (API): overlong ranges are rejected with 400 (bounded-sync guard)", async () => body().bug039ApiOverlongRangesAre());

  test("BUG-039 (UI): /app/calendar renders the Outlook panel and hides the sync button when no connection", async ({
    page,
  }) => body().bug039UiAppCalendarRenders({ page }));
});
