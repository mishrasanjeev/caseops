import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-08-drive.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-08-drive.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when ram-2026-10-08-drive.body.cjs calls it.
import "./support/fixture-process";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-10-08-drive.body.cjs") => require("./ram-2026-10-08-drive.body.cjs");

test("Drive browser emulator cannot activate in production or fetch other fixture bytes", async ({ baseURL, playwright }, testInfo) => body().driveBrowserEmulatorCannotActivateIn({ baseURL, playwright }, testInfo));

for (const viewport of [{ width: 1280, height: 900 }, { width: 393, height: 851 }]) {
  test.describe("Reviewed Drive import at " + viewport.width + "px", () => {
    test.use({ viewport });
    test("Import publishes once, survives reload and downloads byte-identical Matter evidence", async ({ page, baseURL }, testInfo) => body().importPublishesOnceSurvivesReloadAnd({ page, baseURL }, testInfo, { viewport }));

    test("Import 409 refreshes revoked consent and exposes Reconnect without reload", async ({ page, baseURL }, testInfo) => body().import409RefreshesRevokedConsentAnd({ page, baseURL }, testInfo));
  });
}
