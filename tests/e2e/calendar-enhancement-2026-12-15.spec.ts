/**
 * Calendar Enhancement E2E regression suite (2026-12-15).
 *
 * Covers CAL-01 (Agenda view, Month +N more, Week/Day Business 09:00–19:00 vs
 * Full day 00:00–23:00 time slots), CAL-02 (6 quick filters + 5 quick views
 * including Overdue and Completed), CAL-03 (event side panel without forced
 * page navigation, direct matter link, in-place source-of-truth editing),
 * CAL-04 (unified Review required legal date suggestions panel), CAL-05
 * (single source of truth & deduplication), CAL-06 (Daily Briefing,
 * Availability & free-slot check, no technical jargon), and CAL-07 (matter-level
 * permissions, reassignment, and event change history), on desktop and phone.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./calendar-enhancement-2026-12-15.body.cjs") =>
  require("./calendar-enhancement-2026-12-15.body.cjs");

test(
  "Calendar Agenda view, time slots, filters, quick views, event side panel updates, and history",
  async ({ page, request }) => body().desktopCalendarEnhancementJourney({ page, request }),
);

test(
  "Calendar mobile responsive layout across Agenda, time-slotted Day, filters, side panel, and Year view",
  async ({ browser, request }) => body().mobileCalendarEnhancementJourney({ browser, request }),
);
