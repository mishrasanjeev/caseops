import { test } from "./support/prod-diagnostic-test";
import { localTransportHeaders } from "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when platform-report-admin-2026-10-20.body.cjs calls it.
import "./support/platform-report-admin";
// Loaded with the spec so failures inside it keep source maps when platform-report-admin-2026-10-20.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./platform-report-admin-2026-10-20.body.cjs") => require("./platform-report-admin-2026-10-20.body.cjs");

test.use({ extraHTTPHeaders: async ({ baseURL }, use) => {
  if (!baseURL) throw new Error("PRA needs the configured local baseURL.");
  await use(localTransportHeaders(baseURL));
}, storageState: { cookies: [], origins: [] }, trace: "off", screenshot: "off", video: "off", serviceWorkers: "block" });
test.describe.configure({ retries: 0, mode: "default" });

test("PRA-01..08 desktop manager setup MFA reports invite reset and revoke; PRA-09 decoded QR", async ({ page, browser, baseURL }, info) => body().pra0108DesktopManagerSetup({ page, browser, baseURL }, info));

test("[mobile] PRA-01..08 Pixel 5 setup MFA report controls collapse invite reset and revoke; PRA-09 decoded QR", async ({ page, browser, baseURL }, info) => body().mobilePra0108Pixel5({ page, browser, baseURL }, info));
