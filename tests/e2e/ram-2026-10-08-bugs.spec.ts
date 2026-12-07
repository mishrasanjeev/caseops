import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-08-bugs.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-08-bugs.body.cjs calls it.
import "./support/cost-controls";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-10-08-bugs.body.cjs") => require("./ram-2026-10-08-bugs.body.cjs");

test("Offline OAuth harness rejects production activation and validates its provider protocol", async ({ baseURL }, testInfo) => body().offlineOauthHarnessRejectsProductionActivation({ baseURL }, testInfo));

for (const viewport of [{ width: 1280, height: 900 }, { width: 393, height: 851 }]) {
  test.describe("Ram Oct 8 Calendar OAuth at " + viewport.width + "px", () => {
    test.use({ viewport });
    test.beforeEach(async ({ page, baseURL }) => body().beforeEach({ page, baseURL }));

    test("BUG-003: consent returns to Calendar, reload persists, replay cannot degrade it", async ({ page }, testInfo) => body().bug003ConsentReturnsToCalendar({ page }, testInfo));

    test("BUG-003/004: identity rejection is readable and a fresh consent recovers immediately", async ({ page }, testInfo) => body().bug003004IdentityRejectionIs({ page }, testInfo));

    test("BUG-003/004: declined provider consent returns a readable notice and a new consent succeeds", async ({ page }, testInfo) => body().bug003004DeclinedProviderConsent({ page }, testInfo));

    test("BUG-004: an actual in-flight exchange rejects its duplicate without losing the first result", async ({ page, context }) => body().bug004AnActualInFlight({ page, context }));
  });
}
